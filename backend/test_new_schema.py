import asyncio
from db_config import get_pool
from logger_config import logger

async def test_db():
    logger.info("Connecting to DB...")
    pool = await get_pool()
    async with pool.acquire() as conn:
        logger.info("Checking tenants...")
        row = await conn.fetchrow("SELECT COUNT(*) FROM tenants")
        logger.info(f"Tenants count: {row['count']}")
        
        logger.info("Checking whatsapp_credentials...")
        row = await conn.fetchrow("SELECT COUNT(*) FROM whatsapp_credentials")
        logger.info(f"whatsapp_credentials count: {row['count']}")

        logger.info("Checking bot_config left join whatsapp_credentials...")
        q = """
            SELECT bc.bot_name, wc.whatsapp_phone_number_id 
            FROM bot_config bc
            LEFT JOIN whatsapp_credentials wc ON bc.tenant_id = wc.tenant_id
            LIMIT 1
        """
        row = await conn.fetchrow(q)
        if row:
            logger.info(f"Sample row: bot_name={row['bot_name']} wa_id={row['whatsapp_phone_number_id']}")
        else:
            logger.info("No rows found")
            
    logger.info("Tests passed!")

if __name__ == "__main__":
    asyncio.run(test_db())
