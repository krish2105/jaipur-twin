"""The config files parse and point at each other correctly. No value is changed here."""

import json
from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "config"
CONFIG_FILES = [
    "about",
    "agents",
    "city",
    "events",
    "interventions",
    "landmarks",
    "network",
    "pois",
    "realism",
]


def load(name: str) -> dict[str, Any]:
    with (CONFIG / f"{name}.yaml").open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


@pytest.mark.parametrize("name", CONFIG_FILES)
def test_config_file_parses_to_a_mapping(name: str) -> None:
    assert isinstance(load(name), dict)


def test_every_config_file_is_covered() -> None:
    assert sorted(p.stem for p in CONFIG.glob("*.yaml")) == CONFIG_FILES


def test_about_entries_carry_both_languages() -> None:
    about = load("about")
    assert about["about"]["en"] and about["about"]["hi"]
    for key in ("real", "generated", "limits"):
        for entry in about[key]:
            assert entry["en"] and entry["hi"], entry


def test_sun_almanac_carries_its_source() -> None:
    # CLAUDE.md rule 7: published times need a source_url.
    almanac = load("city")["sun"]["almanac"]
    assert almanac["source_url"].startswith("https://")
    for day in almanac["days"]:
        assert day["url"].startswith("https://") and day["sunrise"] and day["sunset"]


def test_landmark_ids_are_unique() -> None:
    ids = [lm["id"] for lm in load("landmarks")["landmarks"]]
    assert len(ids) == len(set(ids))


def test_curated_heights_all_carry_a_source() -> None:
    # CLAUDE.md rule 7: a height needs a source_url, or it stays null.
    for entry in load("landmarks")["curated_heights"]:
        assert entry.get("source_url"), entry


def test_every_event_has_a_date_source_and_a_known_profile() -> None:
    events = load("events")
    for event in events["events"]:
        assert event.get("source_url"), f"{event['id']}: a date needs a source_url"
        assert event["profile"] in events["profiles"], event["id"]


def test_event_attendance_is_marked_as_an_assumption() -> None:
    # No sourced daily attendance exists yet, so every event must say so.
    for event in load("events")["events"]:
        assert event.get("is_assumption") is True, event["id"]


def test_event_references_resolve() -> None:
    events = load("events")["events"]
    event_ids = {event["id"] for event in events}
    landmark_ids = {lm["id"] for lm in load("landmarks")["landmarks"]}
    network = load("network")
    node_ids = {node["id"] for node in network["nodes"]}
    for event in events:
        if "venue" in event:
            assert event["venue"] in landmark_ids, event["id"]
        if "zone" in event:
            assert event["zone"] in network["zones"], event["id"]
        for node in event.get("route", []):
            assert node in node_ids, f"{event['id']}: route node {node}"
        for other in event.get("coincides_with", []):
            assert other in event_ids, f"{event['id']}: coincides_with {other}"


def test_network_references_resolve() -> None:
    landmark_ids = {lm["id"] for lm in load("landmarks")["landmarks"]}
    nodes = load("network")["nodes"]
    node_ids = [node["id"] for node in nodes]
    assert len(node_ids) == len(set(node_ids))
    for node in nodes:
        if "landmark" in node:
            assert node["landmark"] in landmark_ids, node["id"]
        for anchor in node.get("near", []):
            assert anchor in set(node_ids) | landmark_ids, f"{node['id']}: near {anchor}"


def test_there_are_nine_interventions_owned_by_the_four_specialists() -> None:
    interventions = load("interventions")["interventions"]
    assert len(interventions) == 9
    assert {spec["specialist"] for spec in interventions.values()} == {
        "streets",
        "transit",
        "traffic",
        "venue",
    }


@pytest.mark.xfail(
    strict=True,
    reason="config/interventions.yaml names zones johari_axis and tripolia_axis that "
    "config/network.yaml does not define yet (proposed change, Phase 0 report)",
)
def test_pedestrianise_zones_are_defined_in_the_network() -> None:
    zones = load("interventions")["interventions"]["pedestrianise_zone"]["params"]["zone"]["enum"]
    assert set(zones) <= set(load("network")["zones"])


def test_shares_sum_to_one() -> None:
    for name, profile in load("events")["profiles"].items():
        if "mode_share" in profile:
            assert sum(profile["mode_share"].values()) == pytest.approx(1.0), name
    assert sum(load("realism")["vehicles"]["mix"].values()) == pytest.approx(1.0)


def test_wordmark_matches_the_city_config() -> None:
    city = load("city")["city"]
    for lang in ("en", "hi"):
        path = ROOT / "apps" / "web" / "src" / "messages" / f"{lang}.json"
        messages = json.loads(path.read_text(encoding="utf-8"))["messages"]
        assert messages["wordmark_latin"] == city["name"].upper()
        assert messages["wordmark_devanagari"] == city["name_hi"]
