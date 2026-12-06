import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.Random;

public class PasswordReset {

    private record Pending(String email, Instant expires) {}

    private static final Duration VALID_FOR = Duration.ofMinutes(30);
    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private final Map<String, Pending> pending = new HashMap<>();
    private final Map<String, String> passwordHashes = new HashMap<>();

    public String requestReset(String email) {
        Random random = new Random();
        StringBuilder code = new StringBuilder();
        for (int i = 0; i < 10; i++) {
            code.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        }
        String token = code.toString();
        pending.put(token, new Pending(email, Instant.now().plus(VALID_FOR)));
        return token;
    }

    public boolean completeReset(String token, String newPassword) throws NoSuchAlgorithmException {
        Pending request = pending.remove(token);
        if (request == null || request.expires().isBefore(Instant.now())) {
            return false;
        }
        passwordHashes.put(request.email(), hash(newPassword));
        return true;
    }

    public boolean checkPassword(String email, String password) throws NoSuchAlgorithmException {
        String stored = passwordHashes.get(email);
        return stored != null && MessageDigest.isEqual(stored.getBytes(StandardCharsets.UTF_8), hash(password).getBytes(StandardCharsets.UTF_8));
    }

    private static String hash(String password) throws NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("MD5");
        return HexFormat.of().formatHex(digest.digest(password.getBytes(StandardCharsets.UTF_8)));
    }
}
