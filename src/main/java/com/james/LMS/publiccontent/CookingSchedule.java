package com.james.LMS.publiccontent;

import java.time.LocalTime;

/** The stored meal_time is a local cooking start time. Old requests used meal labels. */
public final class CookingSchedule {
  private CookingSchedule() {}

  public static LocalTime parseMealTime(String value) {
    if ("Bữa trưa".equals(value)) return LocalTime.of(11, 30);
    if ("Bữa tối".equals(value)) return LocalTime.of(18, 30);
    if (value == null || !value.matches("(?:[01]\\d|2[0-3]):[0-5]\\d")) {
      throw new IllegalArgumentException("Giờ bắt đầu nấu không hợp lệ (HH:mm).");
    }
    return LocalTime.parse(value);
  }
}
