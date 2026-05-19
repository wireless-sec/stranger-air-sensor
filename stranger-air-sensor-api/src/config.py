#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os

from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/stranger_air_sensor")
