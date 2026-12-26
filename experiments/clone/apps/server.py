import random, secrets, uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body = f"random.getrandbits\t{random.getrandbits(128):032x}\nuuid.uuid4\t{uuid.uuid4()}\nsecrets.token_hex\t{secrets.token_hex(16)}\n"
        self.send_response(200)
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *a):
        pass

HTTPServer(("127.0.0.1", 8080), H).serve_forever()
