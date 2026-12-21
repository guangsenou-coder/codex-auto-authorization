"""Independent RFC 6238 reference vectors; no real account material."""
import base64
import hashlib
import hmac
import struct
import unittest

import pyotp
from oauth_flow import _totp_generator


def reference_code(secret, at, digits=6, interval=30, digest=hashlib.sha1):
    decoded = base64.b32decode(secret + '=' * (-len(secret) % 8))
    mac = hmac.new(decoded, struct.pack('>Q', int(at // interval)), digest).digest()
    offset = mac[-1] & 15
    number = struct.unpack('>I', mac[offset:offset + 4])[0] & 0x7fffffff
    return str(number % (10 ** digits)).zfill(digits)


class RFC6238Tests(unittest.TestCase):
    def test_rfc_sha1_eight_digits(self):
        secret = base64.b32encode(b'12345678901234567890').decode().rstrip('=')
        vectors = [(59, '94287082'), (1111111109, '07081804'),
                   (1111111111, '14050471'), (1234567890, '89005924'),
                   (2000000000, '69279037'), (20000000000, '65353130')]
        totp = pyotp.TOTP(secret, digits=8)
        for at, expected in vectors:
            with self.subTest(at=at):
                self.assertEqual(totp.at(at), expected)
                self.assertEqual(reference_code(secret, at, digits=8), expected)

    def test_engine_six_digits_preserves_zero_and_matches_reference(self):
        secret = base64.b32encode(b'12345678901234567890').decode().rstrip('=')
        generator = _totp_generator(secret)
        for at in range(0, 15000, 30):
            self.assertEqual(generator.at(at), reference_code(secret, at))
            self.assertEqual(len(generator.at(at)), 6)
        self.assertTrue(any(generator.at(at).startswith('0') for at in range(0, 15000, 30)))


if __name__ == '__main__':
    unittest.main()
