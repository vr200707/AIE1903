"""Configure a local portal sender without exposing credentials in logs or command arguments."""
import getpass
import json
import os
import re
import smtplib
import ssl
import tempfile
from pathlib import Path

def main():
    print("AIE1903 · Gmail 发件设置\n请使用 Google 应用专用密码，不要输入账号登录密码。")
    print("https://myaccount.google.com/apppasswords\n")
    folder = Path(__file__).resolve().parents[1]/".cache"/"portal"
    folder.mkdir(parents=True,exist_ok=True)
    while True:
        sender = input("Gmail 发件邮箱（回车退出）: ").strip().lower()
        if not sender:
            return
        if not re.fullmatch(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}",sender):
            print("邮箱格式不正确")
            continue
        password = getpass.getpass("16 位应用专用密码（输入不显示）: ").replace(" ","")
        if not re.fullmatch("[a-zA-Z0-9]{16}",password):
            print("请输入 Google 生成的 16 位应用专用密码。")
            continue
        try:
            with smtplib.SMTP_SSL("smtp.gmail.com",465,timeout=15,context=ssl.create_default_context()) as client:
                client.login(sender,password)
        except smtplib.SMTPAuthenticationError:
            print("Google 未接受该凭证，请核对发件邮箱及应用专用密码。")
            continue
        except OSError:
            print("无法连接 Gmail SMTP，请检查网络后重试。")
            continue
        with tempfile.NamedTemporaryFile(mode="w",dir=folder,delete=False) as f:
            json.dump({"sender":sender,"password":password},f)
        os.replace(f.name,folder/"gmail.json")
        print("验证成功。请返回网站，点击右上角的邮箱图标。")
        return

if __name__=="__main__":
    main()
