from db_config import get_connection
from services.google_auth import get_calendar_service
import datetime

def test_cals():
    conn = get_connection()
    cur = conn.cursor()
    cur.execute("SELECT tenant_id FROM tenant_google_accounts WHERE connected = TRUE")
    rows = cur.fetchall()
    conn.close()
    
    for row in rows:
        tenant_id = row[0]
        print(f"\nTesting tenant: {tenant_id}")
        service = get_calendar_service(tenant_id)
        if not service:
            print("  get_calendar_service returned None!")
            continue
            
        try:
            now = datetime.datetime.utcnow().isoformat() + 'Z'
            events_result = service.events().list(
                calendarId='primary', 
                timeMin=now,
                maxResults=1, 
                singleEvents=True,
                orderBy='startTime'
            ).execute()
            print("  SUCCESS! Events:", len(events_result.get('items', [])))
        except Exception as e:
            print("  API CALL FAILED:", e)

if __name__ == "__main__":
    test_cals()
