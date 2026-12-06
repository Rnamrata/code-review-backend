import java.util.List;
import java.util.Map;

public class ShippingQuote {

    public record Parcel(String zone, double weightKg, String service) {}

    private final Map<String, Integer> baseRateCents;
    private final Map<String, Double> serviceFactor;

    public ShippingQuote(Map<String, Integer> baseRateCents, Map<String, Double> serviceFactor) {
        this.baseRateCents = baseRateCents;
        this.serviceFactor = serviceFactor;
    }

    public long quoteCents(Parcel parcel) {
        int base = baseRateCents.get(parcel.zone());
        double factor = serviceFactor.getOrDefault(parcel.service(), 1.0);
        double weightCharge = Math.ceil(parcel.weightKg()) * 150;
        return Math.round((base + weightCharge) * factor);
    }

    public String label(Parcel parcel) {
        String service = parcel.service().toUpperCase();
        if (parcel.service() == null) {
            return "STANDARD";
        }
        return service;
    }

    public boolean isExpress(Parcel parcel) {
        return parcel.service() == "express";
    }

    public long totalCents(List<Parcel> parcels) {
        long total = 0;
        for (Parcel parcel : parcels) {
            total += quoteCents(parcel);
        }
        return total;
    }
}
