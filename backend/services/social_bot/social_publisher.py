import asyncio
import httpx
import logging
from typing import Dict, List, Optional
from .utils import decrypt_token
from db_config import get_connection, release_connection

logger = logging.getLogger(__name__)

async def publish_to_social(platforms: List[str], copies: Dict[str, str], image_url: Optional[str] = None, tenant_id: str = None) -> Dict:
    results = {}
    conn = get_connection()
    try:
        cur = conn.cursor()
        async with httpx.AsyncClient(timeout=60.0) as client:
            for platform in platforms:
                try:
                    cur.execute(
                        "SELECT access_token, page_id, username FROM social_accounts WHERE tenant_id = %s AND platform = %s",
                        (tenant_id, platform.lower())
                    )
                    row = cur.fetchone()
                    if not row:
                        results[platform] = "not connected"
                        continue
                    
                    token = decrypt_token(row[0])
                    page_id = row[1]
                    caption = copies.get(platform) or copies.get(f"{platform}_copy")
                    
                    if platform == "instagram":
                        if not image_url or image_url == "SKIPPED":
                            results[platform] = "failed: image required for Instagram"
                            continue
                        res = await client.post(f"https://graph.facebook.com/v19.0/{page_id}/media", data={
                            "image_url": image_url, "caption": caption, "access_token": token
                        })
                        if res.status_code == 200:
                            container_id = res.json().get("id")
                            await asyncio.sleep(10) # IG needs time to process
                            pub = await client.post(f"https://graph.facebook.com/v19.0/{page_id}/media_publish", data={
                                "creation_id": container_id, "access_token": token
                            })
                            results[platform] = "success" if pub.status_code == 200 else f"failed: {pub.text}"
                        else: results[platform] = f"failed: {res.text}"
                    
                    elif platform == "facebook":
                        if image_url and image_url != "SKIPPED":
                            res = await client.post(f"https://graph.facebook.com/v19.0/{page_id}/photos", data={
                                "url": image_url, "message": caption, "access_token": token
                            })
                        else:
                            res = await client.post(f"https://graph.facebook.com/v19.0/{page_id}/feed", data={
                                "message": caption, "access_token": token
                            })
                        results[platform] = "success" if res.status_code == 200 else f"failed: {res.text}"
                    
                    elif platform == "linkedin":
                        # Unified LinkedIn API
                        li_person_id = page_id
                        li_headers = {
                            "Authorization": f"Bearer {token}",
                            "X-Restli-Protocol-Version": "2.0.0",
                            "Content-Type": "application/json"
                        }
                        
                        if not li_person_id or not li_person_id.startswith("urn:li:person:"):
                            try:
                                me_res = await client.get("https://api.linkedin.com/v2/userinfo", headers={"Authorization": f"Bearer {token}"})
                                if me_res.status_code == 200:
                                    li_id = me_res.json().get("sub")
                                    li_person_id = f"urn:li:person:{li_id}"
                            except Exception: pass

                        share_content = {"shareCommentary": {"text": caption}, "shareMediaCategory": "NONE"}
                        
                        if image_url and image_url != "SKIPPED":
                            try:
                                # Register upload
                                register_payload = {
                                    "registerUploadRequest": {
                                        "recipes": ["urn:li:digitalmediaRecipe:feedshare-image"],
                                        "owner": li_person_id,
                                        "serviceRelationships": [{"relationshipType": "OWNER", "identifier": "urn:li:userGeneratedContent"}]
                                    }
                                }
                                reg_res = await client.post("https://api.linkedin.com/v2/assets?action=registerUpload", json=register_payload, headers=li_headers)
                                if reg_res.status_code in (200, 201):
                                    reg_data = reg_res.json()
                                    upload_url = reg_data.get("value", {}).get("uploadMechanism", {}).get("com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest", {}).get("uploadUrl")
                                    asset_urn = reg_data.get("value", {}).get("asset")
                                    
                                    if upload_url and asset_urn:
                                        img_res = await client.get(image_url)
                                        if img_res.status_code == 200:
                                            up_res = await client.put(upload_url, content=img_res.content, headers={"Content-Type": "application/octet-stream"})
                                            if up_res.status_code in (200, 201):
                                                share_content["shareMediaCategory"] = "IMAGE"
                                                share_content["media"] = [{"status": "READY", "description": {"text": "AI Content"}, "media": asset_urn, "title": {"text": "Frosty AI"}}]
                            except Exception as e:
                                logger.error(f"LinkedIn image upload error: {e}")

                        li_payload = {
                            "author": li_person_id,
                            "lifecycleState": "PUBLISHED",
                            "specificContent": {"com.linkedin.ugc.ShareContent": share_content},
                            "visibility": {"com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC"}
                        }
                        res = await client.post("https://api.linkedin.com/v2/ugcPosts", json=li_payload, headers=li_headers)
                        results[platform] = "success" if res.status_code == 201 else f"failed: {res.text}"
                except Exception as plat_err:
                    logger.error(f"Error publishing to {platform}: {plat_err}")
                    results[platform] = f"error: {str(plat_err)}"
        cur.close()
    finally:
        release_connection(conn)
    return results
