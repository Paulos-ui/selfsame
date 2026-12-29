<?php
header("Content-Type: text/plain");
echo "random_bytes\t", bin2hex(random_bytes(16)), "\n";
echo "mt_rand\t", sprintf("%08x%08x%08x%08x", mt_rand(), mt_rand(), mt_rand(), mt_rand()), "\n";
