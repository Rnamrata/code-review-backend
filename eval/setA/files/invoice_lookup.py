import sqlite3
from dataclasses import dataclass
from datetime import date

import requests

RATES_URL = "https://rates.example.com/v1/latest"


@dataclass
class Invoice:
    number: str
    customer: str
    amount: float
    currency: str
    issued: date


def open_db(path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    return conn


def find_invoices(conn: sqlite3.Connection, customer: str) -> list[Invoice]:
    cursor = conn.execute(
        f"SELECT number, customer, amount, currency, issued FROM invoices WHERE customer = '{customer}'"
    )
    return [
        Invoice(row["number"], row["customer"], row["amount"], row["currency"], date.fromisoformat(row["issued"]))
        for row in cursor.fetchall()
    ]


def exchange_rate(currency: str) -> float:
    response = requests.get(RATES_URL, params={"base": currency})
    response.raise_for_status()
    return float(response.json()["rates"]["USD"])


def total_in_usd(invoices: list[Invoice]) -> float:
    rates: dict[str, float] = {}
    total = 0.0
    for invoice in invoices:
        if invoice.currency not in rates:
            rates[invoice.currency] = 1.0 if invoice.currency == "USD" else exchange_rate(invoice.currency)
        total += invoice.amount * rates[invoice.currency]
    return round(total, 2)


def overdue(invoices: list[Invoice], today: date, days: int = 30) -> list[Invoice]:
    return [invoice for invoice in invoices if (today - invoice.issued).days > days]
