# Locked file format (".alloo")

Files made by **Lock a file** and opened by **Unlock a file**. Everything uses the browser's
Web Crypto API only: PBKDF2-SHA-256 for the key and AES-256-GCM for the data. All numbers are
big-endian.

## ALLOO2 (current)

### Header (47 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | 6 | magic, ASCII `ALLOO2` |
| 6 | 1 | version, `1` |
| 7 | 4 | PBKDF2 iterations (u32); new files use 600,000. Readers refuse 0 or more than 10,000,000 |
| 11 | 16 | salt (random per file) |
| 27 | 8 | nonce prefix (random per file) |
| 35 | 4 | chunk size C in bytes (u32); new files use 1,048,576. Readers accept 1 KiB to 16 MiB |
| 39 | 8 | plaintext length L (u64) |

### Key

`key = PBKDF2(SHA-256, password, salt, iterations, 256 bits)`, used as an AES-256-GCM key.
The password is normalised to Unicode NFC and encoded as UTF-8 first.

### Chunks

The plaintext is cut into `n = max(1, ceil(L / C))` chunks: every chunk is C bytes except the last,
which holds the rest (an empty plaintext is one empty final chunk). Chunk `i` (from 0) is stored as
AES-GCM ciphertext followed by its 16-byte tag, so a full chunk takes C + 16 bytes, straight after
the header, in order.

- IV (12 bytes) = nonce prefix (8) ‖ u32 `i`
- additional data = the 47 header bytes ‖ u32 `i` ‖ u8 final flag (`1` on chunk `n − 1`, else `0`)

The file is exactly `47 + L + 16·n` bytes long. A reader checks that size first, then every tag.
Because the header, the chunk number and the final flag are covered by every tag, changing any
header byte, reordering, repeating, dropping or adding chunks all make the check fail. If chunk 0
fails, the password is wrong (or the header was changed); a later chunk failing means the file is
damaged.

### What the plaintext holds

The plaintext starts with the original file name, so the name is never stored in the clear:

| Size | Field |
|---|---|
| 2 | name length N (u16), at most 255 |
| N | file name, UTF-8 |
| rest | the file's bytes |

On unlocking, the name is made safe to save: folder separators, control and text-direction
characters and `<>:"/\|?*` become `_`, leading and trailing dots and spaces are dropped, and
reserved Windows names get a `_` in front.

## ALLOO1 (older, still opened)

One piece, opened in memory (up to 256 MB): `ALLOO1` ‖ u32 iterations ‖ 16-byte salt ‖ 12-byte
IV ‖ AES-256-GCM ciphertext and 16-byte tag. Same key derivation, no additional data, no stored
name.
