import os
from dotenv import load_dotenv
from google import genai

load_dotenv()
client = genai.Client()
for m in ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash"]:
    try:
        r = client.models.generate_content(model=m, contents="Say hi")
        print("OK  ", m, "->", r.text.strip()[:30])
    except Exception as e:
        print("FAIL", m, "->", str(e)[:90])