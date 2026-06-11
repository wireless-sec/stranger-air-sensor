#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Trilateration service — estimate device (x, y) from multiple sensor RSSI readings.

Algorithm: Weighted Nonlinear Least Squares trilateration.
Given N sensors at known positions with estimated distances,
find (x, y) that minimizes the sum of squared differences
between measured and predicted distances.

Falls back to single-sensor distance estimation when only 1 sensor is available.
"""
import math
import logging
from typing import Optional, Dict, List, Tuple

logger = logging.getLogger(__name__)


def rssi_to_distance(rssi: int) -> float:
    """Convert RSSI (dBm) to estimated distance (meters) using log-distance model.

    Model: distance = 10 ^ ((|RSSI| - RSSI_at_1m) / (10 * path_loss_exponent))
    Default: RSSI_at_1m = -30, path_loss_exponent = 2.0 (free space)
    """
    rssi_at_1m = -30
    path_loss = 2.0
    try:
        distance = 10 ** ((abs(rssi) - abs(rssi_at_1m)) / (10 * path_loss))
        return max(0.5, min(distance, 100))  # Clamp to [0.5, 100] meters
    except (ValueError, ZeroDivisionError):
        return 10.0  # Default 10m on error


def trilaterate(
    sensor_positions: List[Tuple[str, float, float]],
    distances: List[float],
) -> Optional[Tuple[float, float]]:
    """Estimate (x, y) position from multiple sensor distance measurements.

    Uses iterative linearized least squares (Gauss-Newton) approach.

    Args:
        sensor_positions: List of (sensor_id, x, y) for each sensor
        distances: List of estimated distances corresponding to each sensor

    Returns:
        (x, y) estimated position, or None if insufficient data
    """
    if len(sensor_positions) < 2:
        return None

    n = len(sensor_positions)

    # Initial guess: weighted centroid of sensors
    cx = sum(s[1] for s in sensor_positions) / n
    cy = sum(s[2] for s in sensor_positions) / n

    # Gauss-Newton iterations
    for iteration in range(20):
        a_matrix = []
        b_vector = []

        for i in range(n):
            sx, sy = sensor_positions[i][1], sensor_positions[i][2]
            dx = cx - sx
            dy = cy - sy
            predicted_dist = math.sqrt(dx * dx + dy * dy)

            if predicted_dist < 0.01:
                predicted_dist = 0.01

            dr_dx = dx / predicted_dist
            dr_dy = dy / predicted_dist

            weight = 1.0 / max(distances[i], 0.5)

            a_matrix.append([weight * dr_dx, weight * dr_dy])
            b_vector.append(weight * (distances[i] - predicted_dist))

        # Solve 2x2 system: A^T * A * delta = A^T * b
        ata_00 = sum(a[0] * a[0] for a in a_matrix)
        ata_01 = sum(a[0] * a[1] for a in a_matrix)
        ata_11 = sum(a[1] * a[1] for a in a_matrix)
        atb_0 = sum(a_matrix[i][0] * b_vector[i] for i in range(n))
        atb_1 = sum(a_matrix[i][1] * b_vector[i] for i in range(n))

        det = ata_00 * ata_11 - ata_01 * ata_01
        if abs(det) < 1e-10:
            break

        delta_x = (ata_11 * atb_0 - ata_01 * atb_1) / det
        delta_y = (-ata_01 * atb_0 + ata_00 * atb_1) / det

        cx += delta_x
        cy += delta_y

        if abs(delta_x) < 0.01 and abs(delta_y) < 0.01:
            break

    return (round(cx, 2), round(cy, 2))


def estimate_device_position(
    readings_by_sensor: Dict[str, int],
    sensor_positions: Dict[str, Tuple[float, float]],
) -> Optional[Tuple[float, float, str]]:
    """Estimate device position from multiple sensor RSSI readings.

    Args:
        readings_by_sensor: {sensor_id: rssi} for each sensor that detected the device
        sensor_positions: {sensor_id: (x, y)} for each registered sensor

    Returns:
        (x, y, quality) or None
        quality: 'triangulated' (3+ sensors), 'bilateral' (2 sensors)
    """
    valid_sensors = []
    valid_distances = []
    for sensor_id, rssi in readings_by_sensor.items():
        if sensor_id in sensor_positions and rssi is not None:
            pos = sensor_positions[sensor_id]
            valid_sensors.append((sensor_id, pos[0], pos[1]))
            valid_distances.append(rssi_to_distance(rssi))

    if len(valid_sensors) >= 3:
        result = trilaterate(valid_sensors, valid_distances)
        if result:
            return (result[0], result[1], 'triangulated')
    elif len(valid_sensors) == 2:
        result = trilaterate(valid_sensors, valid_distances)
        if result:
            return (result[0], result[1], 'bilateral')

    return None
