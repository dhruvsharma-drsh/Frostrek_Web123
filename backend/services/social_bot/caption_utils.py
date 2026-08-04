import re
import json

def _extract_captions(content: str) -> dict:
    content = re.sub(r'<think>.*?</think>', '', content, flags=re.DOTALL).strip()
    # Try JSON block extraction
    json_block = re.search(r'```(?:json)?\s*\n?(.*?)\n?\s*```', content, re.DOTALL)
    if json_block:
        try: return json.loads(json_block.group(1).strip())
        except: pass
    # Try finding boundaries
    json_match = re.search(r'\{.*\}', content, re.DOTALL)
    if json_match:
        try: return json.loads(json_match.group())
        except: pass
    # Fallback to manual parsing for simple cases
    result = {}
    for p in ["instagram", "facebook", "linkedin"]:
        match = re.search(rf'"{p}"\s*:\s*"(.*?)"', content, re.DOTALL | re.IGNORECASE)
        if match: result[p] = match.group(1).replace('\\n', '\n')
    return result
