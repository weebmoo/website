const axios = require('axios');

class ProviderService {
  constructor({ name, apiUrl, apiKey }) {
    this.name = name;
    this.apiUrl = apiUrl;
    this.apiKey = apiKey;
  }

  async request(params) {
    const payload = new URLSearchParams({ key: this.apiKey, ...params });
    const { data } = await axios.post(this.apiUrl, payload.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 15000
    });
    return data;
  }

  async fetchServices() {
    return this.request({ action: 'services' });
  }

  async createOrder({ service, link, quantity }) {
    return this.request({ action: 'add', service, link, quantity });
  }

  async getOrderStatus(orderId) {
    return this.request({ action: 'status', order: orderId });
  }
}

module.exports = ProviderService;
