import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public final class LoanSchedule {

    public record Payment(int number, BigDecimal interest, BigDecimal principal, BigDecimal balance) {}

    private static final MathContext PRECISION = MathContext.DECIMAL64;

    private LoanSchedule() {
    }

    public static BigDecimal monthlyPayment(BigDecimal amount, BigDecimal yearlyRatePercent, int months) {
        if (months <= 0) {
            throw new IllegalArgumentException("months must be positive");
        }
        if (yearlyRatePercent.signum() == 0) {
            return amount.divide(BigDecimal.valueOf(months), 2, RoundingMode.HALF_UP);
        }
        BigDecimal rate = yearlyRatePercent.divide(BigDecimal.valueOf(1200), PRECISION);
        BigDecimal growth = BigDecimal.ONE.add(rate).pow(months, PRECISION);
        BigDecimal payment = amount.multiply(rate).multiply(growth).divide(growth.subtract(BigDecimal.ONE), PRECISION);
        return payment.setScale(2, RoundingMode.HALF_UP);
    }

    public static List<Payment> schedule(BigDecimal amount, BigDecimal yearlyRatePercent, int months) {
        BigDecimal payment = monthlyPayment(amount, yearlyRatePercent, months);
        BigDecimal rate = yearlyRatePercent.divide(BigDecimal.valueOf(1200), PRECISION);
        BigDecimal balance = amount;
        List<Payment> payments = new ArrayList<>(months);
        for (int n = 1; n <= months; n++) {
            BigDecimal interest = balance.multiply(rate).setScale(2, RoundingMode.HALF_UP);
            BigDecimal principal = n == months ? balance : payment.subtract(interest);
            balance = balance.subtract(principal);
            payments.add(new Payment(n, interest, principal, balance));
        }
        return Collections.unmodifiableList(payments);
    }

    public static BigDecimal totalInterest(List<Payment> payments) {
        return payments.stream().map(Payment::interest).reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
