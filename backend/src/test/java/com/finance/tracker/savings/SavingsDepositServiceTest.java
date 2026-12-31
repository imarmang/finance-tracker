package com.finance.tracker.savings;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SavingsDepositServiceTest {

    private static final LocalDate DATE = LocalDate.of(2026, 9, 1);

    @Mock
    private SavingsDepositRepository deposits;

    @Mock
    private SavingsAccountRepository accounts;

    private SavingsDepositService service;

    private static SavingsAccount account() {
        return new SavingsAccount(1L, "Emergency fund", "Ally", true, BigDecimal.ZERO, null, BigDecimal.ZERO);
    }

    private void setUp() {
        service = new SavingsDepositService(deposits, accounts);
    }

    /** Stubs the account's balance as of {@code DATE}, with no deposit excluded (the "new entry" case). */
    private void givenBalanceOf(BigDecimal balance) {
        when(accounts.findById(1L)).thenReturn(Optional.of(account()));
        lenient().when(deposits.sumThroughDate(1L, DATE, null)).thenReturn(balance);
    }

    @Test
    void withdrawingMoreThanTheBalanceIsRefused() {
        setUp();
        givenBalanceOf(new BigDecimal("100.00"));
        SavingsDeposit withdrawal = new SavingsDeposit(null, DATE, 1L, new BigDecimal("-150.00"), "");

        assertThrows(InsufficientSavingsBalanceException.class, () -> service.create(withdrawal));
        verify(deposits, never()).save(withdrawal);
    }

    @Test
    void withdrawingExactlyTheBalanceIsAllowed() {
        setUp();
        givenBalanceOf(new BigDecimal("100.00"));
        SavingsDeposit withdrawal = new SavingsDeposit(null, DATE, 1L, new BigDecimal("-100.00"), "");
        when(deposits.save(withdrawal)).thenReturn(withdrawal);

        service.create(withdrawal);

        verify(deposits).save(withdrawal);
    }

    @Test
    void editingAWithdrawalAccountsForItsOwnPreviousAmount() {
        setUp();
        // The balance through this date already reflects a stored -50 withdrawal; raising it to
        // -90 must be checked against the balance as it was before that withdrawal (150), not
        // after it, so excluding deposit 5 from the sum must give back that higher balance.
        SavingsDeposit existing = new SavingsDeposit(5L, DATE, 1L, new BigDecimal("-50.00"), "");
        lenient().when(deposits.findById(5L)).thenReturn(Optional.of(existing));
        when(accounts.findById(1L)).thenReturn(Optional.of(account()));
        when(deposits.sumThroughDate(1L, DATE, 5L)).thenReturn(new BigDecimal("150.00"));
        SavingsDeposit updated = new SavingsDeposit(5L, DATE, 1L, new BigDecimal("-90.00"), "");
        when(deposits.update(5L, updated)).thenReturn(Optional.of(updated));

        service.update(5L, updated);

        verify(deposits).update(5L, updated);
    }

    @Test
    void editingAWithdrawalToExceedItsPriorBalanceIsRefused() {
        setUp();
        // Same starting point as above (balance before this withdrawal was 150), but raising the
        // withdrawal to -200 now overdraws the account and must be refused.
        SavingsDeposit existing = new SavingsDeposit(5L, DATE, 1L, new BigDecimal("-50.00"), "");
        lenient().when(deposits.findById(5L)).thenReturn(Optional.of(existing));
        when(accounts.findById(1L)).thenReturn(Optional.of(account()));
        when(deposits.sumThroughDate(1L, DATE, 5L)).thenReturn(new BigDecimal("150.00"));
        SavingsDeposit updated = new SavingsDeposit(5L, DATE, 1L, new BigDecimal("-200.00"), "");

        assertThrows(InsufficientSavingsBalanceException.class, () -> service.update(5L, updated));
        verify(deposits, never()).update(5L, updated);
    }

    @Test
    void aBackdatedWithdrawalIsCheckedAgainstTheBalanceOnThatDateNotToday() {
        setUp();
        // A $900 deposit landed after this withdrawal's date, so today's running balance (1000)
        // is not what was actually available on DATE; the balance through DATE was only 100.
        LocalDate earlierDate = DATE.minusMonths(1);
        when(accounts.findById(1L)).thenReturn(Optional.of(account()));
        when(deposits.sumThroughDate(1L, earlierDate, null)).thenReturn(new BigDecimal("100.00"));
        SavingsDeposit withdrawal = new SavingsDeposit(null, earlierDate, 1L, new BigDecimal("-150.00"), "");

        assertThrows(InsufficientSavingsBalanceException.class, () -> service.create(withdrawal));
        verify(deposits, never()).save(withdrawal);
    }
}
