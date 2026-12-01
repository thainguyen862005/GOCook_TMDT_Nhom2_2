package com.james.LMS.seller.orders;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.james.LMS.enums.OrderStatus;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.web.server.ResponseStatusException;

class ChefOrderServiceTest {
  final JdbcTemplate jdbc=mock(JdbcTemplate.class);
  final ChefOrderService service=new ChefOrderService(jdbc, org.mockito.Mockito.mock(com.james.LMS.refund.RefundService.class));

  @Test void invalidTransitionsCannotTouchDatabase() {
    var bad=new ChefOrderService.Transition("PENDING","COMPLETED",1L,"");
    var e=assertThrows(ResponseStatusException.class,()->service.transition(2L,4L,bad));
    assertEquals(HttpStatus.CONFLICT,e.getStatusCode());
    verifyNoInteractions(jdbc);
  }

  @Test void chefCannotMarkCustomerAcceptanceOrCancelOrder() {
    for(String target:List.of("COMPLETED","CANCELLED")) {
      var request=new ChefOrderService.Transition("AWAITING_ACCEPTANCE",target,0L,"");
      assertThrows(ResponseStatusException.class,()->service.transition(2L,4L,request));
    }
    verifyNoInteractions(jdbc);
  }

  @Test void staleOrderVersionsAreRejected() {
    doReturn(List.of(5L)).when(jdbc).query(contains("FOR UPDATE OF u"),any(RowMapper.class),eq(5L));
    var actual=new ChefOrderService.OrderRow(11,9,"GC-100","Customer","Menu","MENU",null,null,null,
        2,LocalDateTime.now().plusDays(3),120,new BigDecimal("500000"),"PENDING","HELD",null,0L,null);
    doReturn(List.of(actual)).when(jdbc).query(contains("FOR UPDATE OF o"),any(RowMapper.class),eq(5L),eq(11L));
    var request=new ChefOrderService.Transition("PENDING","CONFIRMED",8L,"");
    var error=assertThrows(ResponseStatusException.class,()->service.transition(5L,11L,request));
    assertEquals(HttpStatus.CONFLICT,error.getStatusCode());
    verify(jdbc,never()).update(contains("UPDATE orders"),any(Object[].class));
  }

  @Test void unpaidOrdersCannotBeAccepted() {
    doReturn(List.of(5L)).when(jdbc).query(contains("FOR UPDATE OF u"),any(RowMapper.class),eq(5L));
    var unpaid=new ChefOrderService.OrderRow(12,0,"GC-UNPAID","Buyer","Menu","MENU",null,null,null,
        3,LocalDateTime.now().plusDays(2),120,new BigDecimal("300000"),"PENDING",null,null,0L,null);
    doReturn(List.of(unpaid)).when(jdbc).query(contains("FOR UPDATE OF o"),any(RowMapper.class),eq(5L),eq(12L));
    doReturn(List.of()).when(jdbc).query(contains("FROM order_escrows WHERE order_id"),any(RowMapper.class),eq(12L));
    var request=new ChefOrderService.Transition("PENDING","CONFIRMED",0L,"");
    var error=assertThrows(ResponseStatusException.class,()->service.transition(5L,12L,request));
    assertEquals(HttpStatus.CONFLICT,error.getStatusCode());
    verify(jdbc,never()).update(anyString(),any(Object[].class));
  }

  @Test void listRejectsExcessivePageSizesAndInvalidStatuses() {
    assertThrows(ResponseStatusException.class,()->service.list(5L,"",0,51,null,null));
    assertThrows(ResponseStatusException.class,()->service.list(5L,"NOT_A_STATUS",0,10,null,null));
    verifyNoInteractions(jdbc);
  }

  @Test void orderSearchRejectsMalformedFiltersBeforeDatabaseAccess() {
    assertThrows(ResponseStatusException.class, () ->
        service.list(5L, "", "x".repeat(101), "", 0, 10, null, null));
    assertThrows(ResponseStatusException.class, () ->
        service.list(5L, "", "", "INVALID", 0, 10, null, null));
    assertThrows(ResponseStatusException.class, () ->
        service.list(5L, "", "", "MENU", -1, 10, null, null));
    verifyNoInteractions(jdbc);
  }

  @Test void orderSearchIsChefScopedAndUsesLiteralParametersInCountAndPage() {
    when(jdbc.queryForObject(contains("EXISTS(SELECT 1 FROM users"), eq(Boolean.class), eq(5L)))
        .thenReturn(true);
    when(jdbc.queryForObject(contains("SELECT count(*) FROM orders"), eq(Long.class), any(Object[].class)))
        .thenReturn(0L);
    service.list(5L, "PENDING", "50%_\\", "MENU", 0, 10, null, null);
    var countArgs = org.mockito.ArgumentCaptor.forClass(Object[].class);
    verify(jdbc).queryForObject(contains("POSITION(LOWER(?)"), eq(Long.class), countArgs.capture());
    assertEquals(5L, countArgs.getValue()[0]);
    assertEquals("PENDING", countArgs.getValue()[1]);
    assertEquals("MENU", countArgs.getValue()[2]);
    assertEquals("50%_\\", countArgs.getValue()[3]);
    assertEquals("50%_\\", countArgs.getValue()[4]);
    assertEquals("50%_\\", countArgs.getValue()[5]);
    verify(jdbc).query(contains("ORDER BY o.scheduled_at DESC"), any(RowMapper.class), any(Object[].class));
  }


  private ChefOrderService.OrderRow pendingWithHold(LocalDateTime starts) {
    var pending=new ChefOrderService.OrderRow(12,0,"GC-PAID","Buyer","Menu","MENU",null,null,null,
        2,starts,120,new BigDecimal("392000"),"PENDING","HELD",null,0L,null);
    doReturn(List.of(5L)).when(jdbc).query(contains("FOR UPDATE OF u"),any(RowMapper.class),eq(5L));
    doReturn(List.of(pending)).when(jdbc).query(contains("FOR UPDATE OF o"),any(RowMapper.class),eq(5L),eq(12L));
    doReturn(List.of("HELD")).when(jdbc).query(contains("FROM order_escrows WHERE order_id"),any(RowMapper.class),eq(12L));
    when(jdbc.queryForObject(contains("SELECT max(ends_at)"),eq(java.sql.Timestamp.class),eq(5L),eq(12L)))
        .thenReturn(java.sql.Timestamp.valueOf(starts.plusHours(3)));
    return pending;
  }

  @Test void paidOrderWithGapCannotBeAcceptedAndRetainsOriginalHold() {
    var starts=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh")).plusDays(2).atTime(19,40);
    pendingWithHold(starts);
    when(jdbc.queryForObject(contains("WITH requested AS"),eq(Boolean.class),eq(5L),
        eq(java.sql.Timestamp.valueOf(starts)),eq(java.sql.Timestamp.valueOf(starts.plusHours(3))))).thenReturn(false);
    var error=assertThrows(ResponseStatusException.class,()->service.transition(5L,12L,
        new ChefOrderService.Transition("PENDING","CONFIRMED",0L,"")));
    assertTrue(error.getReason().contains("22:40"));
    verify(jdbc,never()).update(anyString(),any(Object[].class));
  }

  @Test void anotherActiveBookingStillBlocksAcceptanceAfterCoverageCheck() {
    var starts=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh")).plusDays(2).atTime(19,40);
    pendingWithHold(starts);
    when(jdbc.queryForObject(contains("WITH requested AS"),eq(Boolean.class),eq(5L),
        eq(java.sql.Timestamp.valueOf(starts)),eq(java.sql.Timestamp.valueOf(starts.plusHours(3))))).thenReturn(true);
    when(jdbc.queryForObject(contains("order_id<>?"),eq(Integer.class),eq(5L),eq(12L),
        eq(java.sql.Timestamp.valueOf(starts.plusHours(3))),eq(java.sql.Timestamp.valueOf(starts)))).thenReturn(1);
    var error=assertThrows(ResponseStatusException.class,()->service.transition(5L,12L,
        new ChefOrderService.Transition("PENDING","CONFIRMED",0L,"")));
    assertTrue(error.getReason().contains("trùng lịch"));
    verify(jdbc,never()).update(anyString(),any(Object[].class));
  }

  @Test void coveredPaidOrderKeepsAllThreeHoursWhenAccepted() {
    var starts=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh")).plusDays(2).atTime(19,40);
    var pending=pendingWithHold(starts);
    var startTimestamp=java.sql.Timestamp.valueOf(starts);
    var endTimestamp=java.sql.Timestamp.valueOf(starts.plusHours(3));
    when(jdbc.queryForObject(contains("WITH requested AS"),eq(Boolean.class),eq(5L),eq(startTimestamp),eq(endTimestamp))).thenReturn(true);
    when(jdbc.queryForObject(contains("order_id<>?"),eq(Integer.class),eq(5L),eq(12L),eq(endTimestamp),eq(startTimestamp))).thenReturn(0);
    when(jdbc.update(contains("UPDATE chef_bookings SET"),eq(startTimestamp),eq(endTimestamp),eq(12L),eq(5L))).thenReturn(1);
    when(jdbc.update(contains("UPDATE orders SET status"),eq("CONFIRMED"),eq("CONFIRMED"),eq(12L),eq(5L),eq(0L),eq("PENDING"))).thenReturn(1);
    when(jdbc.queryForObject(contains("EXISTS(SELECT 1 FROM users"),eq(Boolean.class),eq(5L))).thenReturn(true);
    var confirmed=new ChefOrderService.OrderRow(pending.id(),1L,pending.orderCode(),pending.customerName(),
        pending.productName(),pending.serviceType(),null,null,null,2,starts,120,pending.totalAmount(),"CONFIRMED","HELD",null,0L,null);
    doReturn(List.of(confirmed)).when(jdbc).query(contains("AND o.id=?"),any(RowMapper.class),eq(5L),eq(12L));
    // Restore the specific transition lock stub after the broader read stub.
    doReturn(List.of(pending)).when(jdbc).query(contains("FOR UPDATE OF o"),any(RowMapper.class),eq(5L),eq(12L));
    var result=service.transition(5L,12L,new ChefOrderService.Transition("PENDING","CONFIRMED",0L,""));
    assertEquals("CONFIRMED",result.order().status());
    assertEquals(starts.plusHours(3),result.reservedUntil());
    verify(jdbc).update(contains("UPDATE chef_bookings SET"),eq(startTimestamp),eq(endTimestamp),eq(12L),eq(5L));
  }
}
