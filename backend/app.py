from flask import Flask, request, jsonify
from flask_cors import CORS
import requests, os, json, re, pickle
import pandas as pd
from datetime import datetime, timedelta
from dotenv import load_dotenv
from openai import OpenAI
# ─────────────────────────────────────────────
# SETUP
# ─────────────────────────────────────────────
load_dotenv()

app = Flask(__name__)
CORS(app)

GROQ_API_KEY   = os.getenv("GROQ_API_KEY")
WEATHER_API_KEY = os.getenv("WEATHER_API_KEY")

client_ai = OpenAI(
    api_key=GROQ_API_KEY,
    base_url="https://api.groq.com/openai/v1"
)

# Load ML model
model = pickle.load(open("model.pkl", "rb"))
THRESHOLD = 0.65

# ─────────────────────────────────────────────
# CONVERSATION MEMORY
# Stores: { city, intent, date, weather_desc }
# ─────────────────────────────────────────────
chat_memory: dict[str, dict] = {}


# ─────────────────────────────────────────────
# LLM: Extract intent, city, date from message
# ─────────────────────────────────────────────
def extract_all_llm(user_msg: str, memory: dict) -> tuple[str, str, str]:
    """Returns (intent, city, date) using Groq LLM with context injection."""
    context = ""
    if memory:
        context = (
            f"Previous context: city={memory.get('city','')}, "
            f"date={memory.get('date','today')}. "
            "If the user says 'what about tomorrow' or 'and in X' — update accordingly. "
            "If city is not mentioned, return the previous city. "
            "If city cannot be determined at all, return \"None\"."
        )

    try:
        response = client_ai.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[
                {
                    "role": "system",
                    "content": (
                        "You are a weather query parser. "
                        "Return ONLY valid JSON, nothing else.\n"
                        "Format: {\"intent\": \"rain\", \"city\": \"Delhi\", \"date\": \"today\"}\n"
                        "intent values: rain, temperature, wind, humidity, pressure, forecast, hourly, full, non_weather\n"
                        "Use 'non_weather' if the user's message is NOT about weather, climate, or forecasts "
                        "(e.g., sports, celebrities, math, coding, general knowledge).\n"
                        "date values: today, tomorrow, or YYYY-MM-DD\n"
                        f"{context}"
                    )
                },
                {"role": "user", "content": user_msg}
            ],
            temperature=0,
            max_tokens=80
        )

        raw = response.choices[0].message.content.strip()
        print(f"[LLM EXTRACT] {raw}")

        match = re.search(r'\{.*?\}', raw, re.DOTALL)
        if not match:
            raise ValueError("No JSON found in LLM output")

        data   = json.loads(match.group(0))
        intent = data.get("intent", "full")
        city   = data.get("city", "None")
        date   = data.get("date", "today")

        return intent, city, date

    except Exception as e:
        print(f"[LLM EXTRACT ERROR] {e}")
        return "full", "None", "today"


# ─────────────────────────────────────────────
# LLM: Generate human-like summary
# ─────────────────────────────────────────────
def generate_summary(intent: str, weather: dict, prob: float,
                     forecast: list = None, hourly: list = None,
                     date: str = "today") -> str:
    """Generates a conversational 2–3 sentence weather summary via LLM."""
    rp = round(prob * 100, 1)

    # Determine time reference label
    if date == "today":
        time_ref = "today (right now)"
    elif date == "tomorrow":
        time_ref = "tomorrow"
    else:
        time_ref = f"on {date}"

    base = (
        f"City: {weather['city']}\n"
        f"Time reference: {time_ref}\n"
        f"Temperature: {weather['temp']}°C\n"
        f"Humidity: {weather['humidity']}%\n"
        f"Wind: {weather['wind']} m/s\n"
        f"Pressure: {weather['pressure']} hPa\n"
        f"Condition: {weather.get('description', 'N/A')}\n"
        f"ML Rain Probability: {rp}%\n"
        f"Intent: {intent}\n"
    )
    if forecast:
        base += "Forecast: " + ", ".join(
            f"{f['date']}: {f['temp']}°C" for f in forecast[:3]
        ) + "\n"

    try:
        response = client_ai.chat.completions.create(
            model="llama-3.1-8b-instant",
            messages=[
                {
                    "role": "system",
                    "content": (
                        "You are a friendly, conversational AI weather assistant. "
                        "Write a helpful 2–3 sentence response based ONLY on the data provided. "
                        "Be concise, natural, and human — no bullet points, no headers. "
                        "RULES:\n"
                        "1. The 'Time reference' field tells you WHEN this weather is for. "
                        "If it says 'tomorrow', say 'tomorrow'. If 'today', say 'currently' or 'right now'.\n"
                        "2. If rain probability is BELOW 40%, say rain is unlikely — do NOT suggest an umbrella.\n"
                        "3. If rain probability is ABOVE 60%, suggest carrying an umbrella.\n"
                        "4. If intent is 'forecast', briefly mention the multi-day forecast trend from the Forecast data.\n"
                        "5. Never make up data. Only use what is provided."
                    )
                },
                {"role": "user", "content": base}
            ],
            temperature=0.7,
            max_tokens=150
        )
        return response.choices[0].message.content.strip()

    except Exception as e:
        print(f"[LLM SUMMARY ERROR] {e}")
        # Fallback to simple summary
        if rp > 60:
            return f"It's {weather['temp']}°C in {weather['city']} with a {rp}% chance of rain — carry an umbrella!"
        return f"Currently {weather['temp']}°C in {weather['city']}. {weather.get('description', '').capitalize()}. Rain chance is {rp}%."


# ─────────────────────────────────────────────
# DATE PARSER
# ─────────────────────────────────────────────
def parse_date(date_str: str) -> str:
    today = datetime.today()
    if date_str == "today":
        return today.strftime("%Y-%m-%d")
    elif date_str == "tomorrow":
        return (today + timedelta(days=1)).strftime("%Y-%m-%d")
    else:
        return date_str


# ─────────────────────────────────────────────
# OPENWEATHER API
# ─────────────────────────────────────────────
def _build_query(city: str = None, lat: float = None, lon: float = None) -> str:
    """Build the location query param string for OpenWeather API."""
    if lat is not None and lon is not None:
        return f"lat={lat}&lon={lon}"
    return f"q={city}"


def get_current_weather(city: str = None, lat: float = None, lon: float = None) -> dict:
    """Fetches current weather by city name OR lat/lon."""
    q = _build_query(city, lat, lon)
    url = f"https://api.openweathermap.org/data/2.5/weather?{q}&appid={WEATHER_API_KEY}&units=metric"
    resp = requests.get(url, timeout=8)
    data = resp.json()

    if resp.status_code == 404 or data.get("cod") == "404":
        raise ValueError(f"City '{city}' not found. Please check the spelling.")
    if resp.status_code != 200:
        raise ConnectionError(f"Weather API error: {data.get('message', 'unknown error')}")

    return {
        "temp":        data["main"]["temp"],
        "feels_like":  data["main"]["feels_like"],
        "humidity":    data["main"]["humidity"],
        "pressure":    data["main"]["pressure"],
        "wind":        data["wind"]["speed"],
        "city":        data["name"],
        "country":     data["sys"]["country"],
        "description": data["weather"][0]["description"],
        "icon":        data["weather"][0]["icon"],
        "visibility":  data.get("visibility", 10000) // 1000,  # km
    }


def get_forecast(city: str = None, lat: float = None, lon: float = None) -> dict:
    """Fetches 5-day/3-hour forecast by city name OR lat/lon."""
    q = _build_query(city, lat, lon)
    url = f"https://api.openweathermap.org/data/2.5/forecast?{q}&appid={WEATHER_API_KEY}&units=metric"
    resp = requests.get(url, timeout=8)
    data = resp.json()

    if resp.status_code != 200:
        raise ConnectionError(f"Forecast API error: {data.get('message', 'unknown')}")
    return data


# ─────────────────────────────────────────────
# ML RAIN PREDICTION
# ─────────────────────────────────────────────
def predict_rain(weather: dict) -> float:
    """Returns rain probability (0.0–1.0) from ML model."""
    df = pd.DataFrame([{
        "temperature": weather["temp"],
        "humidity":    weather["humidity"],
        "pressure":    weather["pressure"],
        "wind_speed":  weather["wind"]
    }])
    return float(model.predict_proba(df)[0][1])


# ─────────────────────────────────────────────
# EXTRACT WEATHER FOR A SPECIFIC DATE FROM FORECAST
# ─────────────────────────────────────────────
def get_weather_for_date(forecast_raw: dict, target_date: str, current_weather: dict) -> dict:
    """
    Returns a weather dict for the given date.
    If target_date is today, returns current_weather as-is.
    Otherwise, finds the best matching forecast entry (noon preferred).
    """
    today = datetime.today().strftime("%Y-%m-%d")
    if target_date == today:
        return current_weather

    best = None
    for item in forecast_raw["list"]:
        dt_txt = item["dt_txt"]          # "2026-04-28 12:00:00"
        item_date = dt_txt.split(" ")[0]
        item_hour = dt_txt.split(" ")[1]
        if item_date == target_date:
            if best is None or item_hour == "12:00:00":
                best = item
            if item_hour == "12:00:00":
                break  # noon found, stop

    if best is None:
        # Date not in forecast window — fall back to current
        return current_weather

    return {
        "temp":        round(best["main"]["temp"], 1),
        "feels_like":  round(best["main"]["feels_like"], 1),
        "humidity":    best["main"]["humidity"],
        "pressure":    best["main"]["pressure"],
        "wind":        round(best["wind"]["speed"], 1),
        "city":        current_weather["city"],
        "country":     current_weather["country"],
        "description": best["weather"][0]["description"],
        "icon":        best["weather"][0]["icon"],
        "visibility":  current_weather.get("visibility", 10),
    }


# ─────────────────────────────────────────────
# FORECAST PARSERS
# ─────────────────────────────────────────────
def get_5day_forecast(data: dict) -> list:
    """
    Returns up to 5 FUTURE daily entries (today excluded).
    Two-pass: collect best entry per date (noon preferred),
    then sort and return the first 5 future dates.
    """
    today = datetime.today().strftime("%Y-%m-%d")
    date_map: dict[str, dict] = {}   # date -> best forecast item

    for item in data["list"]:
        dt_txt    = item["dt_txt"]       # "2026-04-28 12:00:00"
        item_date = dt_txt.split(" ")[0]
        item_hour = dt_txt.split(" ")[1]

        # Skip today entirely—it's shown in the main weather card
        if item_date == today:
            continue

        if item_date not in date_map:
            date_map[item_date] = item          # first entry for this date
        elif item_hour == "12:00:00":
            date_map[item_date] = item          # upgrade to noon if found

    result = []
    for item_date in sorted(date_map.keys())[:5]:   # up to 5 future days
        item = date_map[item_date]
        result.append({
            "date":        item_date,
            "temp":        round(item["main"]["temp"], 1),
            "temp_min":    round(item["main"]["temp_min"], 1),
            "temp_max":    round(item["main"]["temp_max"], 1),
            "description": item["weather"][0]["description"],
            "icon":        item["weather"][0]["icon"],
            "rain_chance": round(item.get("pop", 0) * 100, 0),
            "humidity":    item["main"]["humidity"],
        })

    return result


def get_hourly(data: dict) -> list:
    """Returns next 8 hourly entries (24 hours)."""
    result = []
    for item in data["list"][:8]:
        result.append({
            "time":        item["dt_txt"],
            "temp":        round(item["main"]["temp"], 1),
            "description": item["weather"][0]["description"],
            "icon":        item["weather"][0]["icon"],
            "rain_chance": round(item.get("pop", 0) * 100, 0),
            "wind":        round(item["wind"]["speed"], 1),
            "humidity":    item["main"]["humidity"],
        })
    return result


# ─────────────────────────────────────────────
# RESPONSE BUILDER
# ─────────────────────────────────────────────
def build_response(intent: str, weather: dict, prob: float,
                   forecast: list, hourly: list, summary: str) -> dict:
    rp = round(prob * 100, 1)
    base = {
        "type":            intent,
        "city":            weather["city"],
        "country":         weather.get("country", ""),
        "temperature":     weather["temp"],
        "feels_like":      weather.get("feels_like", weather["temp"]),
        "humidity":        weather["humidity"],
        "pressure":        weather["pressure"],
        "wind":            weather["wind"],
        "visibility":      weather.get("visibility", 10),
        "description":     weather.get("description", ""),
        "icon":            weather.get("icon", "01d"),
        "rain_probability": rp,
        "summary":         summary,
        "forecast":        forecast,
        "hourly":          hourly,
    }
    return base


# ─────────────────────────────────────────────
# MAIN CHAT ENDPOINT
# ─────────────────────────────────────────────
@app.route("/chat", methods=["POST"])
def chat():
    try:
        body = request.get_json(force=True)
        if not body or "message" not in body:
            return jsonify({"error": "Request body must contain a 'message' field."}), 400

        user_msg = body["message"].strip()
        if not user_msg:
            return jsonify({"error": "Message cannot be empty."}), 400

        user_id = request.remote_addr
        memory  = chat_memory.get(user_id, {})

        # ── 1. Extract intent / city / date ──
        intent, city, date = extract_all_llm(user_msg, memory)

        # ── 1b. Reject non-weather queries ──
        if intent == "non_weather":
            return jsonify({
                "summary": "I'm a weather assistant — I can only help with weather-related queries! 🌤️ "
                           "Try asking about temperature, rain, forecasts, humidity, or wind for any city.",
                "type": "non_weather"
            })

        # ── 2. Resolve city from memory ──
        if city in ("None", "none", "", None):
            city = memory.get("city", "Jalandhar")

        # ── 3. Update memory ──
        chat_memory[user_id] = {"city": city, "intent": intent, "date": date}

        print(f"[CHAT] user={user_id} intent={intent} city={city} date={date}")

        # ── 4. Fetch weather (always get current + forecast) ──
        current_weather = get_current_weather(city)
        forecast_raw    = get_forecast(city)
        forecast        = get_5day_forecast(forecast_raw)   # future days only
        hourly          = get_hourly(forecast_raw)

        # ── 5. Resolve target date's weather for the card ──
        target_date = parse_date(date)
        weather     = get_weather_for_date(forecast_raw, target_date, current_weather)
        prob        = predict_rain(weather)

        # ── 6. LLM summary ──
        summary = generate_summary(intent, weather, prob, forecast, hourly, date)

        # ── 7. Build response ──
        resp = build_response(intent, weather, prob, forecast, hourly, summary)
        return jsonify(resp)

    except ValueError as e:
        # City not found
        print(f"[CHAT ValueError] {e}")
        return jsonify({"error": str(e)}), 404

    except ConnectionError as e:
        print(f"[CHAT ConnectionError] {e}")
        return jsonify({"error": str(e)}), 502

    except Exception as e:
        print(f"[CHAT ERROR] {e}")
        return jsonify({"error": f"Something went wrong: {str(e)}"}), 500


# ─────────────────────────────────────────────
# WEATHER BY COORDINATES (for geolocation)
# ─────────────────────────────────────────────
@app.route("/weather-by-coords", methods=["POST"])
def weather_by_coords():
    """Accepts {lat, lon} and returns full weather data for that location."""
    try:
        body = request.get_json(force=True)
        lat = body.get("lat")
        lon = body.get("lon")

        if lat is None or lon is None:
            return jsonify({"error": "lat and lon are required."}), 400

        lat, lon = float(lat), float(lon)
        print(f"[COORDS] lat={lat}, lon={lon}")

        current_weather = get_current_weather(lat=lat, lon=lon)
        forecast_raw    = get_forecast(lat=lat, lon=lon)
        forecast        = get_5day_forecast(forecast_raw)
        hourly          = get_hourly(forecast_raw)
        weather         = current_weather
        prob            = predict_rain(weather)

        summary = generate_summary("weather", weather, prob, forecast, hourly, "today")
        resp    = build_response("weather", weather, prob, forecast, hourly, summary)
        return jsonify(resp)

    except Exception as e:
        print(f"[COORDS ERROR] {e}")
        return jsonify({"error": str(e)}), 500


# ─────────────────────────────────────────────
# HEALTH CHECK
# ─────────────────────────────────────────────
@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "timestamp": datetime.utcnow().isoformat()})


@app.route("/")
def home():
    return "AI Weather Assistant API 🌤️ — Running"


if __name__ == "__main__":
    app.run(debug=True, port=5000)