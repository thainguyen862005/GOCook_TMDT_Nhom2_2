package com.james.LMS.publiccontent;

import com.james.LMS.config.SecurityUserDetails;
import com.james.LMS.notification.NotificationService;
import org.springframework.transaction.support.TransactionTemplate;
import com.james.LMS.media.ImageFileValidator;
import com.james.LMS.service.CloudinaryService;
import com.james.LMS.seller.orders.ChefScheduleCoverage;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/** Intake only. Booking, quotation and payment are owned by their separate domains. */
@RestController
public class CookingRequestController {
  private final NamedParameterJdbcTemplate jdbc;
  private final CloudinaryService cloudinary;
  private final NotificationService notifications;
  private final TransactionTemplate transactions;
  private final VerifiedLocationService verifiedLocations;
  public CookingRequestController(NamedParameterJdbcTemplate jdbc, CloudinaryService cloudinary,
                                  NotificationService notifications, TransactionTemplate transactions, VerifiedLocationService verifiedLocations) {
    this.jdbc = jdbc; this.cloudinary = cloudinary; this.notifications = notifications;
    this.transactions = transactions; this.verifiedLocations = verifiedLocations;
  }

  public record RequestInput(
      @NotBlank @Size(max=3000) String desiredDishes,
      @NotBlank @Size(max=100) String cuisine,
      @Min(1) @Max(100) int adults,
      @Min(0) @Max(100) int children,
      @Size(max=2000) String avoid,
      @NotBlank @Size(max=50) String spice,
      @NotNull @FutureOrPresent LocalDate mealDate,
      @NotBlank @Size(max=30) String mealTime,
      @NotBlank @Size(min=8, max=500) String address,
      boolean equipment,
      @NotNull @DecimalMin("1") BigDecimal budgetMin,
      @NotNull @DecimalMin("1") BigDecimal budgetMax,
      @Positive Long preferredChefId, @Positive Long preferredMenuId,
      @Size(max=100) String serviceArea) {}

  static Long resolveChefId(Long preferredChefId, Map<String,Object> chosenMenu) {
    // Menu ownership is not Chef assignment. A customer can choose another Chef or request matching.
    return preferredChefId;
  }

  @PostMapping(value="/api/customer/cooking-requests", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
  @PreAuthorize("isAuthenticated()")
  @ResponseStatus(HttpStatus.CREATED)
  public Map<String,String> create(@AuthenticationPrincipal SecurityUserDetails actor,
      @Valid @RequestPart("request") RequestInput data,
      @RequestPart(value="referenceImage",required=false) MultipartFile image) {
    if (actor == null) throw new org.springframework.web.server.ResponseStatusException(HttpStatus.UNAUTHORIZED);
    var verified = jdbc.queryForList("SELECT email_verified FROM users WHERE id=:id AND is_active=true",
        new MapSqlParameterSource("id",actor.getId()));
    if (verified.isEmpty() || !Boolean.TRUE.equals(verified.get(0).get("email_verified")))
      throw new org.springframework.web.server.ResponseStatusException(HttpStatus.FORBIDDEN,"Cần xác minh email.");
    Long recent = jdbc.queryForObject("""
        SELECT COUNT(*) FROM public_cooking_requests WHERE customer_id=:customer
        AND created_at > now()-interval '1 hour'
        """,new MapSqlParameterSource("customer",actor.getId()),Long.class);
    if (recent != null && recent >= 5)
      throw new org.springframework.web.server.ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"Vui lòng thử lại sau.");
    if (data.budgetMax().compareTo(data.budgetMin()) < 0 || data.budgetMax().compareTo(new BigDecimal("1000000000")) > 0)
      throw new IllegalArgumentException("Ngân sách không hợp lệ.");
    if (data.adults() + data.children() > 100) throw new IllegalArgumentException("Số khách vượt giới hạn.");
    Map<String,Object> chosenMenu = null;
    if (data.preferredMenuId() != null) {
      var found = jdbc.queryForList("""
          SELECT p.seller_id AS "chefId",p.unit_price AS "unitPrice",p.name,p.category,
            p.min_guests AS "minGuests",p.max_guests AS "maxGuests"
          FROM products p
          WHERE p.id=:id AND p.is_active=true AND p.status='PUBLISHED'
          """, new MapSqlParameterSource("id",data.preferredMenuId()));
      if (found.isEmpty()) throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST,"Thực đơn không còn phục vụ.");
      chosenMenu=found.get(0);
      int count=data.adults()+data.children();
      if (count < ((Number)chosenMenu.get("minGuests")).intValue() || count > ((Number)chosenMenu.get("maxGuests")).intValue())
        throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST,"Số người ngoài giới hạn thực đơn.");
      // Chef other than the menu creator must quote separately; the creator's fixed price
      // must NEVER be charged on behalf of an unrelated Chef.
    }
    // A general cooking request intentionally has no preferred chef. Avoid Long/long
    // ternary promotion, which would unbox null and throw NullPointerException.
    final Long targetChef = resolveChefId(data.preferredChefId(), chosenMenu);
    final String region = verifiedLocations.confirmCustomer(data.serviceArea(), data.address());
    final var cookingPoint = ServiceGeoArea.customer(region);
    final String foodStyle = chosenMenu == null ? data.cuisine() : String.valueOf(chosenMenu.get("category"));
    final LocalTime mealHour;
    try {
      mealHour = CookingSchedule.parseMealTime(data.mealTime());
    } catch (IllegalArgumentException exception) {
      throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage());
    }
    final LocalDateTime begin = data.mealDate().atTime(mealHour);
    if (!begin.isAfter(LocalDateTime.now(ZoneId.of("Asia/Ho_Chi_Minh"))))
      throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST,"Ngày và giờ nấu phải ở tương lai.");
    if (targetChef != null) {
      var eligible = jdbc.queryForList("""
          SELECT cp.service_area AS "chefArea" FROM chef_profiles cp JOIN users u ON u.id=cp.user_id
          WHERE cp.user_id=:chef AND cp.is_active=true AND cp.is_verified=true
            AND cp.verification_status='APPROVED' AND u.is_active=true
            AND NOT EXISTS (SELECT 1 FROM chef_bookings b WHERE b.chef_id=cp.user_id
              AND b.booking_status='ACTIVE' AND b.starts_at < :endTime AND b.ends_at > :startTime)
            AND %s
          """.formatted(ChefScheduleCoverage.covers("cp.user_id", ":startTime", ":endTime")),new MapSqlParameterSource("chef",targetChef)
          .addValue("startTime",begin).addValue("endTime",begin.plusHours(3)));
      if (eligible.isEmpty() || !ServiceGeoArea.matches((String)eligible.get(0).get("chefArea"),region))
        throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Đầu bếp chưa được duyệt, ngoài bán kính phục vụ, bận lịch hoặc chưa mở đủ 3 giờ liên tục.");
    }
    byte[] imageBytes = image == null || image.isEmpty() ? null : ImageFileValidator.validate(image);
    CloudinaryService.MenuImage uploaded = null;
    // Upload first; delete on failed INSERT to avoid orphaned media.
    if (imageBytes != null) uploaded = cloudinary.uploadMenuImage(imageBytes);
    String code = "REQ-" + UUID.randomUUID().toString().replace("-", "").substring(0, 18).toUpperCase();
    final String uploadedUrl = uploaded == null ? null : uploaded.url();
    try {
      // TransactionTemplate makes commit errors observable here, allowing Cloudinary cleanup.
      transactions.executeWithoutResult(tx -> {
      jdbc.update("""
          INSERT INTO public_cooking_requests(request_code,customer_id,desired_dishes,cuisine,
            adults,children,avoid_ingredients,spice_level,meal_date,meal_time,
            kitchen_address,equipment_available,budget_min,budget_max,reference_image_url,status,preferred_chef_id,preferred_menu_id,requested_area)
          VALUES (:code,:customer,:dishes,:cuisine,:adults,:children,:avoid,:spice,
            :mealDate,:mealTime,:address,:equipment,:budgetMin,:budgetMax,:image,'PENDING',:chef,:menu,:area)
          """, new MapSqlParameterSource().addValue("code", code).addValue("customer", actor.getId())
          .addValue("dishes", data.desiredDishes().trim()).addValue("cuisine", data.cuisine().trim())
          .addValue("adults", data.adults()).addValue("children", data.children())
          .addValue("avoid", data.avoid()).addValue("spice", data.spice())
          .addValue("mealDate", data.mealDate()).addValue("mealTime", mealHour.toString())
          .addValue("address", data.address().trim()).addValue("equipment", data.equipment())
          .addValue("budgetMin", data.budgetMin()).addValue("budgetMax", data.budgetMax())
          .addValue("image", uploadedUrl).addValue("chef",targetChef).addValue("menu",data.preferredMenuId()).addValue("area",region));
      Long requestId=jdbc.queryForObject("SELECT id FROM public_cooking_requests WHERE request_code=:code",
          new MapSqlParameterSource("code",code),Long.class);
      // Match only approved active chefs. Preference is exclusive; general requests receive
      // a small deterministic shortlist based on service area, cuisine/menu and rating.
      // Matching is area and schedule aware. A menu is a recipe reference, not a price promise
      // from another chef. Every matched chef must respond with their own quote.
      // Load approved chefs with a configured point and an available time slot. The
      // final radius check happens in Java to avoid unsafe SQL casts of legacy text.
      var candidates = jdbc.queryForList("""
          SELECT cp.user_id AS "chefId", cp.service_area AS "chefArea",cp.rating,
            EXISTS (SELECT 1 FROM products p WHERE p.seller_id=cp.user_id AND
              p.is_active=true AND p.status='PUBLISHED' AND p.category ILIKE :style) AS "cuisineMatch"
          FROM chef_profiles cp JOIN users u ON u.id=cp.user_id
          WHERE cp.is_active=true AND cp.is_verified=true AND cp.verification_status='APPROVED'
            AND u.is_active=true AND cp.service_area LIKE '%|%|%|%'
            AND (CAST(:preferred AS BIGINT) IS NULL OR cp.user_id=:preferred)
            AND NOT EXISTS (SELECT 1 FROM chef_bookings b WHERE b.chef_id=cp.user_id
              AND b.booking_status='ACTIVE' AND b.starts_at < :endTime AND b.ends_at > :startTime)
            AND %s
          ORDER BY cp.rating DESC,cp.user_id LIMIT 2000
          """.replace("%s", ChefScheduleCoverage.covers("cp.user_id", ":startTime", ":endTime")),new MapSqlParameterSource("preferred",targetChef).addValue("style","%"+foodStyle+"%")
             .addValue("startTime",begin).addValue("endTime",begin.plusHours(3)));
      record Ranked(long chefId, int score, double km, double rating, String reason) {}
      var ranked = new java.util.ArrayList<Ranked>();
      for (var chefRow : candidates) {
        var zone = ServiceGeoArea.savedChef((String)chefRow.get("chefArea"));
        if (zone.isEmpty() || !ServiceGeoArea.matches((String)chefRow.get("chefArea"), region)) continue; // verified ward required
        var c = zone.get();
        double km = ServiceGeoArea.distanceKm(c.center(),cookingPoint);
        if (km > c.radiusKm()) continue;
        boolean cuisineMatch = Boolean.TRUE.equals(chefRow.get("cuisineMatch"));
        if (targetChef == null && !cuisineMatch) continue;
        double rating = chefRow.get("rating") instanceof Number n ? n.doubleValue() : 0d;
        int proximity = 35 - (int)Math.floor(15 * km / c.radiusKm());
        int score = proximity + (cuisineMatch ? 45 : 0) + Math.min(20,Math.max(0,(int)rating)*4);
        String reason = String.format(java.util.Locale.ROOT,
            "Cách vị trí nấu khoảng %.1f km; Chef nhận trong bán kính %d km",km,c.radiusKm());
        ranked.add(new Ranked(((Number)chefRow.get("chefId")).longValue(),score,km,rating,reason));
      }
      ranked.sort(java.util.Comparator.comparingInt(Ranked::score).reversed()
          .thenComparingDouble(Ranked::km).thenComparing(java.util.Comparator.comparingDouble(Ranked::rating).reversed())
          .thenComparingLong(Ranked::chefId));
      for (var candidate : ranked.stream().limit(5).toList())
        jdbc.update("""
          INSERT INTO cooking_request_matches(request_id,chef_id,match_score,match_reason)
          VALUES (:request,:chef,:score,:reason) ON CONFLICT (request_id,chef_id) DO NOTHING
          """,new MapSqlParameterSource("request",requestId).addValue("chef",candidate.chefId())
              .addValue("score",candidate.score()).addValue("reason",candidate.reason()));
      // Do not fabricate an offer from a chef without their consent. All menu requests
      // (including one directed to the original author) await an explicit Chef quote.

      var matchedChefs = jdbc.queryForList(
          "SELECT chef_id FROM cooking_request_matches WHERE request_id=:id",
          new MapSqlParameterSource("id",requestId));
      for (var match : matchedChefs) {
        notifications.sendToUser(((Number)match.get("chef_id")).longValue(),
            "request:matched:"+requestId, "REQUEST", "Có yêu cầu nấu ăn phù hợp",
            "Yêu cầu " + code + " đã được ghép với bạn. Vào xem và gửi báo giá.", "/seller/requests");
      }
      notifications.sendToUser(actor.getId(), "request-created:"+code, "REQUEST", "Đã nhận yêu cầu nấu ăn",
          "Yêu cầu " + code + " đang chờ đầu bếp phản hồi.", "/request-detail?id="+requestId);
      notifications.sendToAdmins("request-new:"+code, "REQUEST", "Yêu cầu nấu ăn mới",
          "Khách hàng vừa gửi yêu cầu " + code + ".", "/admin/cooking-requests");
      });
    } catch (RuntimeException error) {
      if (uploaded != null) {
        try { cloudinary.deleteMenuImage(uploaded.publicId()); }
        catch (RuntimeException cleanup) { error.addSuppressed(cleanup); }
      }
      throw error;
    }
    Long savedId=jdbc.queryForObject("SELECT id FROM public_cooking_requests WHERE request_code=:code",
        new MapSqlParameterSource("code",code),Long.class);
    return Map.of("id",String.valueOf(savedId),"requestCode",code,"status","PENDING");
  }

  /** Administrator queue, deliberately separate from orders / payments. */
  @GetMapping("/api/admin/cooking-requests")
  @PreAuthorize("hasAuthority('ROLE_SYSTEM_ADMIN')")
  public List<Map<String,Object>> listForAdmin(@RequestParam(defaultValue="0") int page) {
    if (page < 0 || page > 100000) throw new IllegalArgumentException("Trang không hợp lệ.");
    return jdbc.queryForList("""
        SELECT r.id,r.request_code AS "requestCode",r.customer_id AS "customerId",
          u.username AS "customerName",r.desired_dishes AS "desiredDishes",r.cuisine,
          r.adults,r.children,r.avoid_ingredients AS "avoid",r.spice_level AS "spice",
          r.meal_date AS "mealDate",r.meal_time AS "mealTime",
          r.kitchen_address AS "address",r.equipment_available AS "equipment",
          r.budget_min AS "budgetMin",r.budget_max AS "budgetMax",
          r.reference_image_url AS "referenceImageUrl",r.status,r.created_at AS "createdAt"
        FROM public_cooking_requests r JOIN users u ON u.id=r.customer_id
        ORDER BY r.created_at DESC LIMIT 30 OFFSET :offset
        """, new MapSqlParameterSource("offset", (long)page * 30));
  }
}
