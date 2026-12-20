# Draws small animated exercise GIFs for the Jarvis mail. Standard library only: runs in the routine's sandbox.
# Usage: python3 figs.py chair-squat glute-bridge  ->  prints "key base64" per picture.
import base64, sys
W, H, FLOOR, DELAY_CS = 120, 90, 82, 90
PAL = [(255,255,255),(23,50,77),(143,179,201),(205,214,221),(232,121,60),(139,152,166),(199,217,228),(243,188,157)]
BG, NEAR, FAR, PROP, ACCENT = 0, 1, 2, 3, 4
SOFT = {NEAR: 5, FAR: 6, PROP: 3, ACCENT: 7}  # edge shade of each colour, so lines aren't jagged
def P(head, neck, hip, na=((60,38),(60,49)), fa=None, nl=((60,65),(60,80)), fl=None, spine=None, held=None):
    return dict(head=head, neck=neck, hip=hip, na=na, fa=fa or na, nl=nl, fl=fl or nl, spine=spine, held=held)
def chair(x=26, back_left=True, seat=58):
    b, f = (x, x+22) if back_left else (x+22, x)
    return [((x,seat),(x+22,seat)), ((b,seat-26),(b,FLOOR)), ((f,seat),(f,FLOOR))]
WALL = [((102,4),(102,FLOOR))]
TABLE = [((88,50),(116,50)), ((110,50),(110,FLOOR))]
NA4, FA4, NL4, FL4 = ((80,62),(80,80)), ((85,62),(85,80)), ((44,80),(22,80)), ((49,80),(27,80))
FOURS = P((90,39),(80,46),(44,46),NA4,FA4,NL4,FL4)
FL, FR = ((55,65),(54,80)), ((65,65),(66,80))
BH, BN, BP = (20,72), (32,76), (62,76)
HOLD = ((74,34),(88,34))
A1, A2 = ((52,38),(46,48)), ((68,38),(76,32))
S = ((60,65),(60,80))
MOVES = {
 "chair-squat": (chair(), [P((60,15),(58,26),(56,50),((70,32),(84,32)),None,((60,65),(62,80))), P((64,24),(58,34),(45,54),((72,36),(86,34)),None,((64,56),(64,80)))]),
 "glute-bridge": ([], [P(BH,BN,BP,((46,79),(58,80)),None,((80,56),(88,80))), P(BH,BN,(60,58),((46,79),(58,80)),None,((82,52),(88,80)))]),
 "calf-raise": (chair(84,False), [P((60,17),(60,28),(60,52),((76,36),(90,38)),None,((60,66),(60,80))), P((60,11),(60,22),(60,46),((76,32),(90,38)),None,((60,60),(60,75)))]),
 "side-leg-raise": (chair(10,False), [P((60,15),(60,26),(60,50),((46,34),(34,32)),((70,38),(68,48)),((66,65),(68,80)),((53,65),(51,80))), P((60,15),(60,26),(60,50),((46,34),(34,32)),((70,38),(68,48)),((74,60),(88,68)),((53,65),(51,80)))]),
 "hip-kickback": ([], [FOURS, P((90,39),(80,46),(44,46),NA4,FA4,((24,42),(6,50)),FL4)]),
 "standing-leg-curl": (chair(88,False), [P((60,16),(60,27),(60,50),HOLD), P((60,16),(60,27),(60,50),HOLD,None,((58,66),(40,60)),S)]),
 "wall-pushup": (WALL, [P((80,18),(71,28),(54,52),((85,29),(100,30)),None,((44,66),(34,80))), P((89,21),(80,31),(60,53),((88,42),(100,30)),None,((46,67),(34,80)))]),
 "incline-pushup": (TABLE, [P((93,24),(82,34),(49,57),((87,42),(92,50)),None,((32,68),(16,80))), P((96,38),(84,46),(50,63),((78,58),(92,50)),None,((33,71),(16,80)))]),
 "knee-pushup": ([], [P((94,36),(82,44),(48,62),((83,62),(84,80)),None,((30,80),(12,80))), P((93,54),(81,60),(48,69),((70,70),(84,80)),None,((30,80),(12,80)))]),
 "chair-dip": (chair(14,True,50), [P((50,19),(46,30),(52,54),((42,40),(36,50)),None,((76,54),(78,80))), P((50,31),(46,42),(52,66),((30,40),(36,50)),None,((76,58),(78,80)))]),
 "towel-row": ([], [P((70,18),(62,28),(52,52),((74,36),(86,36)),None,((56,66),(56,80)),held=((86,36),(96,28))), P((70,18),(62,28),(52,52),((46,40),(62,38)),None,((56,66),(56,80)),held=((62,38),(72,30)))]),
 "wall-angel": ([], [P((60,22),(60,33),(60,56),((44,34),(44,20)),((76,34),(76,20)),FL,FR), P((60,22),(60,33),(60,56),((48,24),(54,8)),((72,24),(66,8)),FL,FR)]),
 "dead-bug": ([], [P(BH,BN,BP,((34,60),(34,46)),None,((62,54),(80,54))), P(BH,BN,BP,((34,60),(34,46)),((22,62),(10,54)),((82,68),(102,76)),((62,54),(80,54)))]),
 "bird-dog": ([], [FOURS, P((90,39),(80,46),(44,46),NA4,((97,42),(112,38)),((24,44),(6,44)),FL4)]),
 "side-plank-knees": ([], [P((14,54),(26,62),(54,74),((22,80),(36,80)),((38,68),(54,74)),((82,80),(102,80))), P((14,44),(26,54),(54,64),((22,80),(36,80)),((38,60),(54,64)),((82,80),(102,80)))]),
 "knee-plank": ([], [P((96,54),(84,60),(50,67),((84,80),(100,80)),None,((20,80),(6,80)))]),
 "cat-cow": ([], [P((92,56),(80,46),(44,46),NA4,FA4,NL4,FL4,spine=(62,36)), P((93,34),(80,44),(44,44),NA4,FA4,NL4,FL4,spine=(62,54))]),
 "child-pose": ([], [FOURS, P((72,72),(60,70),(30,62),((82,76),(100,80)),None,((46,80),(14,80)))]),
 "hip-flexor-stretch": ([], [P((60,18),(59,30),(58,54),((70,44),(84,56)),None,((84,58),(84,80)),((40,80),(20,80))), P((66,20),(65,32),(64,58),((74,46),(84,56)),None,((84,58),(84,80)),((40,80),(20,80)))]),
 "hamstring-stretch": ([], [P((56,14),(54,26),(52,50),((62,38),(68,50)),None,((68,64),(84,76)),((50,66),(48,80))), P((82,26),(72,34),(52,50),((78,48),(82,62)),None,((68,64),(84,76)),((50,66),(48,80)))]),
 "walk": ([], [P((62,16),(60,27),(58,50),((68,38),(76,46)),((50,38),(44,48)),((68,64),(76,80)),((52,66),(42,80))), P((62,16),(60,27),(58,50),((50,38),(44,48)),((68,38),(76,46)),((52,66),(42,80)),((68,64),(76,80)))]),
 "march": ([], [P((60,16),(60,27),(60,50),A1,A2,((76,54),(74,70)),S), P((60,16),(60,27),(60,50),A2,A1,S,((76,54),(74,70)))]),
 "shadow-box": ([], [P((60,17),(58,28),(54,52),((74,30),(94,28)),((62,40),(72,30)),((66,66),(68,80)),((46,66),(38,80))), P((60,17),(58,28),(54,52),((62,40),(72,30)),((74,30),(94,28)),((66,66),(68,80)),((46,66),(38,80)))]),
 "step-touch": ([], [P((68,16),(68,27),(68,50),((56,36),(48,28)),((80,36),(88,28)),((58,65),(50,80)),((76,65),(78,80))), P((52,16),(52,27),(52,50),((40,36),(32,28)),((64,36),(72,28)),((44,65),(42,80)),((62,65),(70,80)))]),
 "reverse-lunge": (chair(84,False), [P((60,15),(60,26),(60,50),((74,34),(88,38)),None,((60,65),(60,80))), P((58,25),(58,36),(58,60),((72,44),(88,40)),None,((52,74),(36,80)),((72,64),(72,80)))]),
 "wall-sit": (WALL, [P((96,17),(96,28),(94,52),((90,40),(82,48)),None,((79,60),(77,80))), P((96,23),(96,34),(94,58),((88,46),(80,56)),None,((78,60),(78,80)))]),
 "single-leg-bridge": ([], [P(BH,BN,(62,76),((46,79),(58,80)),None,((80,56),(88,80)),((76,66),(90,58))), P(BH,BN,(60,58),((46,79),(58,80)),None,((82,52),(88,80)),((73,50),(86,42)))]),
 "good-morning": ([], [P((60,15),(60,26),(60,50),((68,34),(64,28)),None,((60,65),(60,80))), P((84,26),(74,32),(52,48),((80,40),(74,34)),None,((58,64),(58,80)))]),
 "superman": ([], [P((98,73),(86,76),(56,76),((100,78),(112,78)),None,((40,78),(24,79))), P((98,67),(86,72),(56,76),((98,68),(110,62)),None,((40,74),(24,70)))]),
 "shoulder-tap": (TABLE, [P((93,24),(82,34),(49,57),((87,42),(92,50)),None,((32,68),(16,80))), P((93,24),(82,34),(49,57),((88,40),(83,35)),((87,42),(92,50)),((32,68),(16,80)))]),
}
def seg(img, a, b, width, col):
    r = width / 2
    ax, ay, bx, by = *a, *b
    dx, dy = bx - ax, by - ay
    len2 = dx*dx + dy*dy or 1
    for y in range(max(0, int(min(ay, by) - r - 1)), min(H, int(max(ay, by) + r + 2))):
        for x in range(max(0, int(min(ax, bx) - r - 1)), min(W, int(max(ax, bx) + r + 2))):
            t = max(0, min(1, ((x-ax)*dx + (y-ay)*dy) / len2))
            d = ((x-ax-t*dx)**2 + (y-ay-t*dy)**2) ** 0.5
            if d <= r - 0.2: img[y][x] = col
            elif d <= r + 0.5 and img[y][x] == BG: img[y][x] = SOFT[col]
def limb(img, start, joints, col, width):
    pts = [start, *joints]
    for a, b in zip(pts, pts[1:]): seg(img, a, b, width, col)
def frame(props, p):
    img = [[BG]*W for _ in range(H)]
    seg(img, (4,FLOOR), (W-4,FLOOR), 2, PROP)
    for a, b in props: seg(img, a, b, 3, PROP)
    limb(img, p["hip"], p["fl"], FAR, 5)
    limb(img, p["neck"], p["fa"], FAR, 4)
    limb(img, p["neck"], ([p["spine"]] if p["spine"] else []) + [p["hip"]], NEAR, 6)
    limb(img, p["hip"], p["nl"], NEAR, 5)
    limb(img, p["neck"], p["na"], NEAR, 4)
    if p["held"]: limb(img, p["held"][0], [p["held"][1]], ACCENT, 3)
    seg(img, p["head"], p["head"], 13, ACCENT)
    return img
def lzw(pixels, min_code=3):
    clear, end = 1 << min_code, (1 << min_code) + 1
    table, size, nxt, out, buf, bits = {}, min_code + 1, end + 1, bytearray(), 0, 0
    def emit(code):
        nonlocal buf, bits
        buf |= code << bits
        bits += size
        while bits >= 8:
            out.append(buf & 255); buf >>= 8; bits -= 8
    emit(clear)
    cur = pixels[0]
    for px in pixels[1:]:
        key = (cur, px)
        if key in table: cur = table[key]; continue
        emit(cur)
        if nxt == 4096:
            emit(clear); table, size, nxt = {}, min_code + 1, end + 1
        else:
            table[key] = nxt; nxt += 1
            if nxt > (1 << size): size += 1
        cur = px
    emit(cur); emit(end)
    if bits: out.append(buf & 255)
    return bytes(out)
def word(n): return n.to_bytes(2, "little")
def gif_frame(img, prev):
    x0, y0, x1, y1 = 0, 0, W, H
    if prev:  # second frame stores only the changed area, which keeps the file small
        ys = [y for y in range(H) if img[y] != prev[y]] or [0]
        xs = [x for x in range(W) if any(img[y][x] != prev[y][x] for y in range(H))] or [0]
        x0, y0, x1, y1 = min(xs), min(ys), max(xs) + 1, max(ys) + 1
    data = lzw([img[y][x] for y in range(y0, y1) for x in range(x0, x1)])
    blocks = b"".join(bytes([len(data[i:i+255])]) + data[i:i+255] for i in range(0, len(data), 255))
    return (b"\x21\xf9\x04\x04" + word(DELAY_CS) + b"\x00\x00" + b"\x2c" + word(x0) + word(y0) + word(x1-x0) + word(y1-y0)
            + b"\x00\x03" + blocks + b"\x00")
def gif(key):
    props, poses = MOVES[key]
    out = b"GIF89a" + word(W) + word(H) + b"\xf2\x00\x00" + bytes(c for rgb in PAL for c in rgb)
    out += b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00"
    prev = None
    for p in poses:
        img = frame(props, p)
        out += gif_frame(img, prev)
        prev = img
    return out + b"\x3b"
if __name__ == "__main__":
    for key in sys.argv[1:]:
        print(key, base64.b64encode(gif(key)).decode() if key in MOVES else "UNKNOWN")
