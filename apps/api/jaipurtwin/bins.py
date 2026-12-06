"""15-minute bins in Asia/Kolkata (IST, UTC+05:30, no daylight saving)."""

from __future__ import annotations

import numpy as np

BIN_MIN = 15
BINS_PER_DAY = 96


def minutes(hhmm: str) -> int:
    """'HH:MM' -> minutes after midnight ('24:00' is 1440)."""
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def hhmm(total: int) -> str:
    return f"{total // 60:02d}:{total % 60:02d}"


def window_bins(start: str = "06:00", end: str = "24:00") -> np.ndarray:
    """Bin indices of the day (0..95) from start (inclusive) to end (exclusive)."""
    return np.arange(minutes(start) // BIN_MIN, minutes(end) // BIN_MIN)


def bin_labels(bins: np.ndarray) -> list[str]:
    return [hhmm(int(b) * BIN_MIN) for b in bins]


def bin_centres_min(bins: np.ndarray) -> np.ndarray:
    return bins.astype(float) * BIN_MIN + BIN_MIN / 2


def active(bins: np.ndarray, start: str, end: str) -> np.ndarray:
    """True for bins whose start lies in [start, end)."""
    t = bins * BIN_MIN
    return (t >= minutes(start)) & (t < minutes(end))
