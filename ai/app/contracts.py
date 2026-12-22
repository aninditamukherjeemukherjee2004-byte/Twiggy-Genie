"""Offline, shared Draft 2020-12 validators. No network schema resolution."""
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[2] / "contracts"
commerce, intent = [(ROOT / f"{name}.schema.json").read_bytes()
                    for name in ("commerce", "intent")]
CONTRACT_DIGEST = sha256(commerce + intent).hexdigest()
registry = Registry()
schemas = [json.loads(raw, parse_float=Decimal) for raw in (commerce, intent)]
for schema in schemas:
    Draft202012Validator.check_schema(schema)
    registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))

validators = {
    name: Draft202012Validator({"$ref": schemas[0]["$id"] + "#/$defs/" + name},
                               registry=registry, format_checker=FormatChecker())
    for name in schemas[0]["$defs"]
}
validators["Intent"] = Draft202012Validator(schemas[1], registry=registry, format_checker=FormatChecker())


def validate(name: str, payload: object) -> bool:
    value = json.loads(json.dumps(payload, allow_nan=False), parse_float=Decimal)
    return validators[name].is_valid(value)

