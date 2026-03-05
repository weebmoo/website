require('dotenv').config();
const db = require('../config/db');
const ProviderService = require('../services/providerService');

const provider = new ProviderService({
  name: process.env.PROVIDER_NAME || 'Yoxok',
  apiUrl: process.env.PROVIDER_API_URL || 'https://yoxok.com/api/v2',
  apiKey: process.env.PROVIDER_API_KEY || ''
});

(async () => {
  const [orders] = await db.query("SELECT id, provider_order_id FROM orders WHERE provider_order_id IS NOT NULL AND status IN ('Pending','Processing') LIMIT 200");
  for (const order of orders) {
    try {
      const statusPayload = await provider.getOrderStatus(order.provider_order_id);
      await db.query('UPDATE orders SET status = ?, provider_payload = ? WHERE id = ?', [statusPayload.status || 'Unknown', JSON.stringify(statusPayload), order.id]);
    } catch (error) {
      await db.query('INSERT INTO api_logs (provider_name, endpoint, request_body, response_body, status) VALUES (?, ?, ?, ?, ?)', [
        provider.name,
        provider.apiUrl,
        JSON.stringify({ orderId: order.provider_order_id }),
        JSON.stringify({ message: error.message }),
        'error'
      ]);
    }
  }
  console.log(`Updated ${orders.length} order(s).`);
  process.exit(0);
})();
