
import sys
sys.path.append('.')
from services.handoff import list_requests_sync
try:
    print(list_requests_sync(tenant_id='test'))
except Exception as e:
    print(e)

