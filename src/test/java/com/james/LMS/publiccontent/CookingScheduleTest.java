package com.james.LMS.publiccontent;

import static org.junit.jupiter.api.Assertions.*;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.Locale;
import org.junit.jupiter.api.Test;

class CookingScheduleTest {
  @Test void acceptsEveryMinute() {
    for (int h = 0; h < 24; h++) for (int m = 0; m < 60; m++) {
      String value = String.format(Locale.ROOT, "%02d:%02d", h, m);
      assertEquals(LocalTime.of(h, m), CookingSchedule.parseMealTime(value));
    }
  }
  @Test void preservesLegacyRequests() {
    assertEquals(LocalTime.of(11, 30), CookingSchedule.parseMealTime("Bữa trưa"));
    assertEquals(LocalTime.of(18, 30), CookingSchedule.parseMealTime("Bữa tối"));
  }
  @Test void rejectsInvalidValues() {
    for (String invalid : new String[]{null, "", "24:00", "12:60", "9:05", "12:00:00", "08:00\n"}) {
      assertThrows(IllegalArgumentException.class, () -> CookingSchedule.parseMealTime(invalid));
    }
  }
  @Test void lateNightBookingEndsNextDay() {
    var start = LocalDate.of(2026, 12, 2).atTime(CookingSchedule.parseMealTime("23:45"));
    assertEquals(LocalDate.of(2026, 12, 3).atTime(2, 45), start.plusHours(3));
  }
}
