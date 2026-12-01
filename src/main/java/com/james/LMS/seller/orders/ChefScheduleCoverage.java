package com.james.LMS.seller.orders;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import org.springframework.jdbc.core.JdbcTemplate;

/** Shared PostgreSQL 16 availability predicate. All reservation writers lock the Chef first. */
public final class ChefScheduleCoverage {
  private ChefScheduleCoverage() {}

  public static final int RESERVED_MINUTES = 180;

  // Expressions are internal SQL identifiers or bind placeholders, never user input.
  public static String covers(String chef, String start, String end) {
    return """
        COALESCE((SELECT range_agg(tsrange(s.service_date + s.start_time,
            s.service_date + s.end_time, '[)')) @> tsrange(CAST(%s AS timestamp), CAST(%s AS timestamp), '[)')
          FROM seller_schedules s WHERE s.seller_id=%s AND s.is_active=true AND s.available=true
            AND s.service_date BETWEEN CAST(%s AS date) AND CAST(%s AS date)), false)
        """.formatted(start, end, chef, start, end);
  }

  public static boolean isCovered(JdbcTemplate jdbc, long chef, LocalDateTime start, LocalDateTime end) {
    // A CTE avoids repeating positional parameters; dates/times are Vietnam wall time.
    return Boolean.TRUE.equals(jdbc.queryForObject("""
        WITH requested AS (SELECT CAST(? AS bigint) AS chef, CAST(? AS timestamp) AS starts,
            CAST(? AS timestamp) AS ends)
        SELECT %s FROM requested r
        """.formatted(covers("r.chef", "r.starts", "r.ends")), Boolean.class,
        chef, Timestamp.valueOf(start), Timestamp.valueOf(end)));
  }
}
