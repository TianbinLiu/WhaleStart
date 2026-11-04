# Two hub backgrounds from the pet sprite: awake (as is, on a sky-blue disc) and asleep (eyes closed, navy disc, Zzz).
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SRC = r'C:\Users\tliu7\WeChatAgent\app\resources\project\public\console\whale-pet\DSniang1.png'
OUT = r'C:\Users\tliu7\WeChatAgent\app\resources\project\public\console\whale-pet'
pet = Image.open(SRC).convert('RGBA')
W = H = 610
SKIN = (255, 237, 230, 255)
INK = (38, 48, 92, 255)


def disc(colors):
    """radial background disc: list of (radius_fraction, rgb)"""
    bg = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(bg)
    cx, cy, r = W / 2, H / 2, W / 2
    steps = 60
    for i in range(steps, 0, -1):
        f = i / steps
        # interpolate colour by radius
        for (fa, ca), (fb, cb) in zip(colors, colors[1:]):
            if fa <= f <= fb:
                t = (f - fa) / (fb - fa) if fb > fa else 0
                col = tuple(int(ca[k] + (cb[k] - ca[k]) * t) for k in range(3))
                break
        else:
            col = colors[-1][1]
        rr = r * f
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=col + (255,))
    return bg


def compose(bg, sprite, offset=(0, 40), scale=1.0):
    s = sprite if scale == 1 else sprite.resize((int(W * scale), int(H * scale)), Image.LANCZOS)
    out = bg.copy()
    out.alpha_composite(s, (offset[0] + (W - s.width) // 2, offset[1]))
    # clip to the disc
    mask = Image.new('L', (W, H), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, W - 1, H - 1), fill=255)
    out.putalpha(mask)
    return out


# ---- awake: the sprite as it is, sky disc
awake = compose(disc([(0, (232, 240, 255)), (0.7, (196, 212, 250)), (1, (150, 172, 235))]), pet)
awake.save(OUT + r'\hub-awake.png')

# ---- asleep: paint the eyes shut
sleep = pet.copy()
d = ImageDraw.Draw(sleep)
# cover each eye (ball + upper lash bar) with skin
# only below the fringe line (~y 338): the hair above stays, the top sliver of the lash bar reads as the shut lid
patch = Image.new('L', (W, H), 0)
pd = ImageDraw.Draw(patch)
for (x0, y0, x1, y1) in [(214, 336, 318, 442), (376, 340, 486, 446)]:
    pd.ellipse((x0, y0, x1, y1), fill=255)
    pd.rounded_rectangle((x0 + 6, y0 - 8, x1 - 6, y0 + 30), radius=12, fill=255)
patch = patch.filter(ImageFilter.GaussianBlur(2.5))
skin_layer = Image.new('RGBA', (W, H), SKIN)
sleep = Image.composite(skin_layer, sleep, patch)
d = ImageDraw.Draw(sleep)
# closed eyes: a thick downward arc (︶) for each, slightly tilted like the originals
def closed_eye(cx, cy, w, tilt):
    for t in range(0, 100):
        pass
    bbox = (cx - w // 2, cy - 34, cx + w // 2, cy + 34)
    d.arc(bbox, start=20 + tilt, end=160 + tilt, fill=INK, width=14)
    # soften the ends with round caps
    import math
    for ang in (20 + tilt, 160 + tilt):
        a = math.radians(ang)
        ex = cx + (w / 2) * math.cos(a); ey = cy + 34 * math.sin(a)
        d.ellipse((ex - 7, ey - 7, ex + 7, ey + 7), fill=INK)
closed_eye(266, 380, 92, -6)
closed_eye(431, 386, 96, 6)
# a sleepy blush under each eye
blush = Image.new('RGBA', (W, H), (0, 0, 0, 0))
bd = ImageDraw.Draw(blush)
bd.ellipse((224, 400, 300, 428), fill=(255, 170, 170, 90))
bd.ellipse((396, 406, 472, 434), fill=(255, 170, 170, 90))
blush = blush.filter(ImageFilter.GaussianBlur(6))
sleep.alpha_composite(blush)

night = compose(disc([(0, (58, 72, 128)), (0.65, (30, 40, 86)), (1, (14, 20, 52))]), sleep)
# dim the sprite a touch for night
shade = Image.new('RGBA', (W, H), (10, 14, 40, 255))
mask = Image.new('L', (W, H), 0)
ImageDraw.Draw(mask).ellipse((0, 0, W - 1, H - 1), fill=60)
shade.putalpha(mask)
night.alpha_composite(shade)
# Zzz, top-left, growing
font_path = r'C:\Windows\Fonts\segoeuib.ttf'
try:
    ImageFont.truetype(font_path, 10)
except Exception:
    font_path = r'C:\Windows\Fonts\arialbd.ttf'
zd = ImageDraw.Draw(night)
for (x, y, size, alpha) in [(118, 150, 44, 200), (160, 104, 62, 230), (216, 44, 84, 255)]:
    f = ImageFont.truetype(font_path, size)
    zd.text((x + 3, y + 3), 'z', font=f, fill=(0, 0, 0, 90))
    zd.text((x, y), 'z', font=f, fill=(228, 234, 255, alpha))
night.save(OUT + r'\hub-sleep.png')

# contact sheet for review
sheet = Image.new('RGBA', (W * 2 + 20, H), (255, 255, 255, 255))
sheet.alpha_composite(awake, (0, 0)); sheet.alpha_composite(night, (W + 20, 0))
sheet.convert('RGB').save(sys.argv[1] if len(sys.argv) > 1 else 'hub-sheet.png')
print('ok')
