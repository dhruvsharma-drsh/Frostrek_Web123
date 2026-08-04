import os
import io
import base64
import logging
from PIL import Image, ImageDraw, ImageFont

logger = logging.getLogger(__name__)

BRAND_STYLES = {
    "tech_ai": """
- Futuristic AI infrastructure visualization
- Glowing teal / cyan neural network connections
- 3D isometric data architecture with floating nodes
- Warm soft beige background
- Cinematic lighting, deep shadows
- Professional enterprise SaaS marketing quality
""",
    "minimal": """
- Ultra-clean flat design
- Pure white or light grey background
- Subtle thin geometric shapes
- Muted pastel accents, lots of negative space
- Simple, elegant, modern Swiss-style
""",
    "bold_vibrant": """
- Dark navy or black background
- Bold electric blue, violet, hot pink gradient accents
- High contrast, dynamic diagonal energy lines
- Cinematic glow and lens flare effects
- Maximum impact, social media scroll-stopper
"""
}

def _sanitize_b64(b64_str: str) -> str:
    """Strip data-URL prefix and fix base64 padding."""
    if not b64_str:
        return b64_str
    if "base64," in b64_str:
        b64_str = b64_str.split("base64,", 1)[1]
    b64_str = b64_str.strip().replace("\n", "").replace("\r", "")
    missing_padding = len(b64_str) % 4
    if missing_padding:
        b64_str += "=" * (4 - missing_padding)
    return b64_str

def _composite_logo_onto_image(image_bytes: bytes, logo_b64: str, brand_name: str = "") -> bytes:
    """Overlay the user-provided logo (base64) onto the top-right corner of the generated image."""
    try:
        # Open the generated image
        base_img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
        w, h = base_img.size

        # Decode the user's logo
        clean_b64 = _sanitize_b64(logo_b64)
        logo_data = base64.b64decode(clean_b64)
        logo_img = Image.open(io.BytesIO(logo_data)).convert("RGBA")

        # Scale logo to ~8% of image width
        logo_target_w = max(int(w * 0.08), 40)
        aspect = logo_img.height / logo_img.width
        logo_target_h = int(logo_target_w * aspect)
        logo_img = logo_img.resize((logo_target_w, logo_target_h), Image.Resampling.LANCZOS)

        # Position: top-right with padding
        padding = int(w * 0.03)
        
        text_w = 0
        font = None
        if brand_name:
            try:
                # Common fonts usually available on Linux containers/Windows
                font_paths = [
                    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                    "C:\\Windows\\Fonts\\arialbd.ttf",
                    "/System/Library/Fonts/Helvetica.ttc"
                ]
                for p in font_paths:
                    if os.path.exists(p):
                        font = ImageFont.truetype(p, size=max(int(w * 0.025), 14))
                        break
                if not font:
                    font = ImageFont.load_default()
            except Exception:
                font = ImageFont.load_default()
            
            draw = ImageDraw.Draw(base_img)
            bbox = draw.textbbox((0, 0), brand_name, font=font)
            text_w = bbox[2] - bbox[0]

        gap = int(padding * 0.5) if brand_name else 0
        total_width = logo_target_w + gap + text_w
        pos_x = w - padding - total_width
        pos_y = padding

        base_img.paste(logo_img, (pos_x, pos_y), logo_img)

        if brand_name and font:
            text_x = pos_x + logo_target_w + gap
            text_y = pos_y + (logo_target_h // 2) - 8
            # Draw shadow then text
            draw.text((text_x + 1, text_y + 1), brand_name, fill=(0, 0, 0, 180), font=font)
            draw.text((text_x, text_y), brand_name, fill=(255, 255, 255, 230), font=font)

        output = io.BytesIO()
        base_img.convert("RGB").save(output, format="JPEG", quality=92)
        return output.getvalue()
    except Exception as e:
        logger.error(f"Logo composite error: {e}")
        return image_bytes
