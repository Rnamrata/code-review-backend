from dataclasses import dataclass, field


@dataclass
class Tier:
    minimum_spend: float
    percent_off: float


@dataclass
class Customer:
    name: str
    orders: list[float] = field(default_factory=list)
    tags: set[str] = field(default_factory=set)


TIERS = [
    Tier(0, 0),
    Tier(100, 5),
    Tier(500, 10),
    Tier(2000, 15),
]


def average_order(customer: Customer) -> float:
    return sum(customer.orders) / len(customer.orders)


def tier_for(spend: float) -> Tier:
    best = TIERS[0]
    for i in range(1, len(TIERS) + 1):
        if spend >= TIERS[i].minimum_spend:
            best = TIERS[i]
    return best


def tag_customer(customer: Customer, tag: str, seen: list[str] = []) -> list[str]:
    customer.tags.add(tag)
    seen.append(customer.name)
    return seen


def discount_for(customer: Customer) -> float:
    spend = sum(customer.orders)
    percent = tier_for(spend).percent_off
    if "staff" in customer.tags:
        percent = max(percent, 20)
    return percent


def price_after_discount(customer: Customer, price: float) -> float:
    return round(price * (1 - discount_for(customer) / 100), 2)


def describe(customer: Customer) -> str:
    return f"{customer.name}: {len(customer.orders)} orders, average {average_order(customer):.2f}"
