import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

public class App {
    static final SecureRandom secure = new SecureRandom();
    static final Random plain = new Random();

    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(8080), 0);
        server.createContext("/", exchange -> {
            byte[] bytes = new byte[16];
            secure.nextBytes(bytes);
            String body = "SecureRandom\t" + HexFormat.of().formatHex(bytes) + "\n"
                + "UUID.randomUUID\t" + UUID.randomUUID() + "\n"
                + "java.util.Random\t" + String.format("%016x%016x", plain.nextLong(), plain.nextLong()) + "\n"
                + "ThreadLocalRandom\t" + String.format("%016x%016x", ThreadLocalRandom.current().nextLong(), ThreadLocalRandom.current().nextLong()) + "\n";
            byte[] out = body.getBytes();
            exchange.sendResponseHeaders(200, out.length);
            exchange.getResponseBody().write(out);
            exchange.close();
        });
        server.start();
    }
}
