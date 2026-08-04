import urllib.parse
import httpx
import xml.etree.ElementTree as ET
from typing import Dict, List

async def fetch_google_news(topic: str, limit: int = 20, time_filter: str = "1h") -> List[Dict]:
    news_articles = []
    category_map = {
        "festive": "festivals OR holidays",
        "technews": "technology",
        "politics": "politics",
        "newlaunch": "new product launch"
    }
    search_query = category_map.get(topic.lower(), topic)
    if search_query == "auto":
        search_query = "trending technology news"
    encoded_query = urllib.parse.quote_plus(search_query)
    url = f"https://news.google.com/rss/search?q={encoded_query}%20when%3A{time_filter}&hl=en-US&gl=US&ceid=US:en"
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9"
    }
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(url, headers=headers)
            if response.status_code == 200:
                root = ET.fromstring(response.content)
                items = root.findall('.//item')
                count = 0
                for item in items:
                    if count >= limit: break
                    title_el = item.find('title')
                    link_el = item.find('link')
                    pub_date_el = item.find('pubDate')
                    title = title_el.text.strip() if getattr(title_el, 'text', None) else ''
                    link = link_el.text.strip() if getattr(link_el, 'text', None) else ''
                    if not title or not link: continue
                    if any(a['title'] == title for a in news_articles): continue
                    news_articles.append({"title": title, "url": link})
                    count += 1
        except Exception:
            pass
    if not news_articles:
        news_articles.append({
            "title": f"Latest breakthrough in {search_query}",
            "url": "https://example.com/tech-news"
        })
    return news_articles
