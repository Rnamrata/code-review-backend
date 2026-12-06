import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;

public class OrderRepository {

    public record Order(long id, String customer, String status, double total) {}

    private final DataSource dataSource;

    public OrderRepository(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    public List<Order> findByStatus(String status) throws SQLException {
        List<Order> orders = new ArrayList<>();
        Connection connection = dataSource.getConnection();
        Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT id, customer, status, total FROM orders WHERE status = '" + status + "'");
        while (rows.next()) {
            orders.add(new Order(rows.getLong("id"), rows.getString("customer"), rows.getString("status"), rows.getDouble("total")));
        }
        return orders;
    }

    public boolean markShipped(long id) {
        String sql = "UPDATE orders SET status = 'SHIPPED' WHERE id = ?";
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setLong(1, id);
            return statement.executeUpdate() == 1;
        } catch (SQLException e) {
        }
        return false;
    }

    public double revenue() throws SQLException {
        String sql = "SELECT COALESCE(SUM(total), 0) FROM orders WHERE status = 'SHIPPED'";
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(sql);
             ResultSet rows = statement.executeQuery()) {
            rows.next();
            return rows.getDouble(1);
        }
    }
}
