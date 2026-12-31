package com.finance.tracker.savings;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SavingsDepositService {

    private final SavingsDepositRepository repository;
    private final SavingsAccountRepository accounts;

    public SavingsDepositService(SavingsDepositRepository repository, SavingsAccountRepository accounts) {
        this.repository = repository;
        this.accounts = accounts;
    }

    public List<SavingsDeposit> findAll() {
        return repository.findAll();
    }

    public List<SavingsDeposit> findByMonth(YearMonth month) {
        return repository.findByMonth(month);
    }

    public SavingsDeposit get(Long id) {
        return repository.findById(id).orElseThrow(() -> new SavingsDepositNotFoundException(id));
    }

    /**
     * Locks the account first so a concurrent create/update against it cannot read the same
     * pre-write balance; the second caller blocks here until the first transaction commits.
     */
    @Transactional
    public SavingsDeposit create(SavingsDeposit deposit) {
        SavingsAccount account = requireAccount(deposit.accountId());
        accounts.lock(account.id());
        BigDecimal balanceBeforeThisOne = balanceThroughDate(account, deposit.date(), null);
        requireSufficientBalance(account, balanceBeforeThisOne, deposit.amount());
        return repository.save(deposit);
    }

    @Transactional
    public SavingsDeposit update(Long id, SavingsDeposit deposit) {
        get(id);
        SavingsAccount account = requireAccount(deposit.accountId());
        accounts.lock(account.id());
        BigDecimal balanceBeforeThisOne = balanceThroughDate(account, deposit.date(), id);
        requireSufficientBalance(account, balanceBeforeThisOne, deposit.amount());
        return repository.update(id, deposit).orElseThrow(() -> new SavingsDepositNotFoundException(id));
    }

    public void delete(Long id) {
        if (!repository.deleteById(id)) {
            throw new SavingsDepositNotFoundException(id);
        }
    }

    /** A deposit must point at a real account, since the FK would otherwise surface as an opaque database error. */
    private SavingsAccount requireAccount(Long accountId) {
        return accounts.findById(accountId).orElseThrow(() -> new SavingsAccountNotFoundException(accountId));
    }

    /**
     * The account's balance as of {@code date}, counting only deposits dated on or before it, so a
     * backdated withdrawal is checked against the balance that actually existed then rather than
     * today's total. {@code excludeId} leaves out the deposit being edited; null for a new one.
     */
    private BigDecimal balanceThroughDate(SavingsAccount account, LocalDate date, Long excludeId) {
        return account.openingBalance().add(repository.sumThroughDate(account.id(), date, excludeId));
    }

    /** A withdrawal (a negative amount) is refused if it would take the account below a zero balance. */
    private void requireSufficientBalance(SavingsAccount account, BigDecimal balanceBeforeThisOne, BigDecimal amount) {
        if (balanceBeforeThisOne.add(amount).signum() < 0) {
            throw new InsufficientSavingsBalanceException(account.name());
        }
    }
}
