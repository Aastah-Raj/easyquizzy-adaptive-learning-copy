# import os
# import json
# import re
# from groq import Groq
# from dotenv import load_dotenv

# load_dotenv()

# client = Groq(api_key=os.getenv("GROQ_API_KEY"))

# GROQ_MODEL = "llama-3.1-8b-instant"  # Fast and free on Groq


# def _extract_json_array(raw: str) -> list:
#     """
#     Robustly extract a JSON array from an LLM response, handling:
#     - Markdown code fences (```json ... ``` or ``` ... ```)
#     - Extra text before/after the JSON (e.g. "Here are the questions:\n[...]")
#     - Empty or malformed responses
#     """
#     raw = (raw or "").strip()

#     # Try to find a JSON array anywhere in the text (handles fences + extra text)
#     match = re.search(r'\[.*\]', raw, re.DOTALL)
#     if match:
#         candidate = match.group(0)
#     else:
#         # Fallback: strip markdown fences manually
#         candidate = raw
#         if candidate.startswith("```"):
#             parts = candidate.split("```")
#             candidate = parts[1] if len(parts) > 1 else ""
#             if candidate.startswith("json"):
#                 candidate = candidate[4:]
#         candidate = candidate.strip()

#     if not candidate:
#         raise ValueError(f"AI returned an empty/invalid response. Raw response was: {raw[:500]!r}")

#     try:
#         return json.loads(candidate)
#     except json.JSONDecodeError as e:
#         raise ValueError(
#             f"AI returned invalid JSON ({e}). Raw response was: {raw[:500]!r}"
#         ) from e


# # ─── Generate Questions ───────────────────────────────────
# def generate_questions(topic: str, exam: str, difficulty: int, count: int = 5) -> list:
#     prompt = f"""Generate {count} multiple choice questions for Indian exam: {exam}
# Topic: {topic}
# Difficulty: {difficulty}/5 (1=easy, 5=very hard)

# Return ONLY a JSON array, no extra text. Format:
# [
#   {{
#     "question": "Question text here?",
#     "options": ["Option A", "Option B", "Option C", "Option D"],
#     "correct_index": 0,
#     "explanation": "Brief explanation of why the answer is correct."
#   }}
# ]

# Rules:
# - Questions must be relevant to {exam} exam syllabus
# - Options must be plausible (no obviously wrong options)
# - correct_index is 0-based (0=A, 1=B, 2=C, 3=D)
# - Explanation must be concise (1-2 sentences)
# - No markdown, just pure JSON array"""

#     response = client.chat.completions.create(
#         model=GROQ_MODEL,
#         messages=[{"role": "user", "content": prompt}],
#         temperature=0.7,
#         max_tokens=2000,
#     )

#     raw = response.choices[0].message.content
#     questions = _extract_json_array(raw)
#     return questions


# # ─── Generate AI Explanation ──────────────────────────────
# def generate_explanation(question: str, options: list, correct_index: int, topic: str) -> str:
#     correct_option = options[correct_index] if correct_index < len(options) else ""

#     prompt = f"""Explain why this answer is correct for an Indian competitive exam student.

# Question: {question}
# Options: {', '.join([f'{chr(65+i)}) {o}' for i, o in enumerate(options)])}
# Correct Answer: {chr(65+correct_index)}) {correct_option}
# Topic: {topic}

# Give a clear, concise explanation in 2-3 sentences. Focus on the key concept.
# No markdown formatting."""

#     response = client.chat.completions.create(
#         model=GROQ_MODEL,
#         messages=[{"role": "user", "content": prompt}],
#         temperature=0.3,
#         max_tokens=300,
#     )

#     return response.choices[0].message.content.strip()


# # ─── Generate Daily GK Brief ──────────────────────────────
# def generate_gk_brief(articles: list) -> str:
#     headlines = "\n".join([f"- {a}" for a in articles[:10]])

#     prompt = f"""Write a short daily current affairs brief for Indian competitive exam students.
# Based on these headlines:
# {headlines}

# Write 3-4 sentences covering the most important points.
# Keep it factual and exam-relevant. No markdown."""

#     response = client.chat.completions.create(
#         model=GROQ_MODEL,
#         messages=[{"role": "user", "content": prompt}],
#         temperature=0.5,
#         max_tokens=300,
#     )

#     return response.choices[0].message.content.strip()


# # ─── Generate GK Questions from News ─────────────────────
# def generate_gk_questions(articles: list, count: int = 5) -> list:
#     headlines = "\n".join([f"- {a}" for a in articles[:10]])

#     prompt = f"""Generate {count} current affairs MCQ questions for Indian competitive exams.
# Based on these news headlines:
# {headlines}

# Return ONLY a JSON array:
# [
#   {{
#     "question": "Question text?",
#     "options": ["Option A", "Option B", "Option C", "Option D"],
#     "correct_index": 0,
#     "explanation": "Why this is correct.",
#     "category": "Politics/Economy/Science/Sports/International"
#   }}
# ]

# Rules:
# - Questions must be based on the provided headlines
# - Make options realistic and tricky
# - correct_index is 0-based
# - No markdown, pure JSON only"""

#     response = client.chat.completions.create(
#         model=GROQ_MODEL,
#         messages=[{"role": "user", "content": prompt}],
#         temperature=0.7,
#         max_tokens=2000,
#     )

#     raw = response.choices[0].message.content
#     questions = _extract_json_array(raw)
#     return questions


# # ─── Adaptive Hint ────────────────────────────────────────
# def generate_hint(question: str, topic: str) -> str:
#     prompt = f"""Give a helpful hint for this exam question without revealing the answer.

# Question: {question}
# Topic: {topic}

# Hint should guide the student's thinking. 1-2 sentences only. No markdown."""

#     response = client.chat.completions.create(
#         model=GROQ_MODEL,
#         messages=[{"role": "user", "content": prompt}],
#         temperature=0.4,
#         max_tokens=150,
#     )

#     return response.choices[0].message.content.strip()