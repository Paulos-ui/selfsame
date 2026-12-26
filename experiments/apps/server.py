import random, secrets, uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

def draw():
    yield f"random.getrandbits\t{random.getrandbits(128):032x}"
    yield f"uuid.uuid4\t{uuid.uuid4()}"
    yield f"secrets.token_hex\t{secrets.token_hex(16)}"

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(("\n".join(draw()) + "\n").encode())

    def log_message(self, *a):
        pass

HTTPServer(("127.0.0.1", 8080), H).serve_forever()
