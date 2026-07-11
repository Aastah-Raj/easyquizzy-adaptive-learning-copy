import smtplib
from email.mime.text import MIMEText

SMTP_EMAIL = "arforfp@gmail.com"
SMTP_APP_PASSWORD = "kcfimmqvwhlabeug"

msg = MIMEText("This is a test email")
msg["Subject"] = "Test Email"
msg["From"] = SMTP_EMAIL
msg["To"] = SMTP_EMAIL

try:
    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(SMTP_EMAIL, SMTP_APP_PASSWORD)
        server.sendmail(SMTP_EMAIL, [SMTP_EMAIL], msg.as_string())
    print("Email sent successfully!")
except Exception as e:
    print("Failed:", e)