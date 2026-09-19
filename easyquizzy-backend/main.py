from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from routers import auth, profile, stats, quiz, gk, battle, recommendations, password_reset, billing

app = FastAPI(title="EasyQuizzy API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)
app.include_router(auth.router)
app.include_router(profile.router)
app.include_router(stats.router)
app.include_router(quiz.router)
app.include_router(gk.router)
app.include_router(battle.router)
app.include_router(recommendations.router)
app.include_router(password_reset.router)
app.include_router(billing.router)

@app.get("/")
def root():
    return {"status": "EasyQuizzy API running!"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)