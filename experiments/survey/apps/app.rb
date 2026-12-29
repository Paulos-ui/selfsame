require "socket"
require "securerandom"

server = TCPServer.new("0.0.0.0", 8080)
loop do
  client = server.accept
  # Read the request up to its blank line; nothing in it matters.
  while (line = client.gets) && line != "\r\n"; end
  body = "SecureRandom.hex\t#{SecureRandom.hex(16)}\n" \
         "SecureRandom.uuid\t#{SecureRandom.uuid}\n" \
         "rand\t#{format('%032x', rand(2**128))}\n"
  client.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}")
  client.close
end
