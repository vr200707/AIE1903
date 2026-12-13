"""Run from the project root with python -m scripts.setup_gmail."""
import argparse
import getpass
import os
import sys
from email.headerregistry import Address

from app import notifications


def mailbox(value):
    try:
        addr = Address(addr_spec=value.strip())
    except (ValueError, IndexError) as exc:
        raise argparse.ArgumentTypeError("Invalid email address") from exc
    if not addr.username or not addr.domain:
        raise argparse.ArgumentTypeError("Enter one complete email address")
    return addr.addr_spec


def main():
    parser = argparse.ArgumentParser(description="Test Gmail SMTP and save the workflow sender locally.")
    parser.add_argument("--sender", type=mailbox, required=True)
    parser.add_argument("--to", type=mailbox, required=True)
    args = parser.parse_args()
    if notifications.SMTP_SETTINGS_PATH.exists():
        parser.error("A workflow sender is already configured. No changes made.")
    if not sys.stdin.isatty():
        parser.error("Use an interactive terminal.")
    print(f"Send one test email from {args.sender} to {args.to}, then save the sender locally.")
    password = getpass.getpass("Google app password (hidden): ").replace(" ", "")
    if len(password) != 16 or not password.isascii() or not password.isalnum():
        parser.error("Expected a 16-character Google app password.")
    settings = dict(smtp_host="smtp.gmail.com", smtp_port=465, tls=True,
                    username=args.sender, from_email=args.sender, password=password)
    try:
        notifications._send_with_settings(settings, to=args.to,
            subject="AIE1903 recruitment email test",
            body_text="This is a test email from the AIE1903 recruitment platform. No action is required.")
    except (OSError, ValueError) as exc:
        parser.error(notifications.delivery_error(exc))
    print("Gmail accepted the test message. Inbox delivery is unconfirmed.")
    previous = os.umask(0o077)
    try:
        notifications.save_smtp_settings(settings)
    finally:
        os.umask(previous)
    print("Saved workflow sender settings locally.")


if __name__ == "__main__":
    main()
