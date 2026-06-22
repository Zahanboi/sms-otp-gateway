const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');

const app = express();
app.set('trust proxy', 1);
app.use(express.json());

const PORT = 3002;
const API_KEY = 'your-secret-api-key';
const DEVICE_TOKEN = 'your-device-bearer-token';

// ==========================================
// 1. Backend Rate Limiting
// ==========================================
// Limit requests per IP to prevent spam attacks
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: { error: 'Too many requests from this IP, please try again after 15 minutes' }
});

// ==========================================
// 2. Memory Queue & Throttling setup
// ==========================================
const smsQueue = [];
let lastSentTime = 0;
const THROTTLE_MS = 5000; // 5 seconds cool-down throttling

// ==========================================
// 3. Security: Device Authentication
// ==========================================
const authenticateDevice = (req, res, next) => {
  const authHeader = req.headers.authorization;
  // ADD THESE TWO LOGS
  console.log(`[Auth Check] Request from IP: ${req.ip}`);
  console.log(`[Auth Check] Provided Header: '${authHeader}' | Expected: 'Bearer ${DEVICE_TOKEN}'`);
  
  if (authHeader && authHeader === `Bearer ${DEVICE_TOKEN}`) {
    next();
  } else {
    res.status(401).json({ error: 'Unauthorized device token' });
  }
};

// ==========================================
// Third-Party API Endpoint
// ==========================================
app.post('/api/request-otp', apiLimiter, (req, res) => {
  // Simple API Key check for the 3rd party
  const apiKey = req.headers['x-api-key'];
  if (apiKey !== API_KEY) {
    return res.status(401).json({ error: 'Invalid API Key' });
  }

  const { phoneNumber } = req.body;
  
  // Basic E.164 phone number validation
  if (!phoneNumber || !/^\+?[1-9]\d{1,14}$/.test(phoneNumber)) {
    return res.status(400).json({ error: 'Invalid phone number format. Use E.164.' });
  }

  // Generate a secure 6-digit OTP
  const otp = crypto.randomInt(100000, 999999).toString();
  
  // Create Job Payload
  const job = {
    id: crypto.randomUUID(),
    phoneNumber,
    otp,
    message: `Your OTP is ${otp}. Do not share this with anyone.`,
    status: 'pending',
    createdAt: new Date()
  };

  // Push to memory queue
  smsQueue.push(job);
  console.log(`[Queue] Job ${job.id} added. Pending jobs: ${smsQueue.length}`);

  res.status(202).json({ 
    success: true, 
    message: 'OTP request queued successfully',
    jobId: job.id
  });
});

// ==========================================
// React Native App Endpoints
// ==========================================

// Endpoint for app to poll pending jobs
app.get('/api/device/next-job', authenticateDevice, (req, res) => {
  console.log(`[Device] Polled for jobs. Queue length: ${smsQueue.length}`);
  const now = Date.now();
  
  if (smsQueue.length === 0) {
    return res.status(200).json({ hasJob: false });
  }

  // 4. SMS Cool-down Throttling execution
  if (now - lastSentTime < THROTTLE_MS) {
    return res.status(200).json({ hasJob: false, reason: 'throttled' });
  }

  // Dequeue job
  const job = smsQueue.shift(); 
  lastSentTime = now;
  job.status = 'processing';

  console.log(`[Processing] Dispensing job ${job.id} to device.`);

  res.status(200).json({
    hasJob: true,
    job: {
      id: job.id,
      phoneNumber: job.phoneNumber,
      message: job.message
    }
  });
});

// Endpoint for app to report success/failure
app.post('/api/device/job-status', authenticateDevice, (req, res) => {
  const { jobId, status, error } = req.body;
  
  if (!jobId || !status) {
    return res.status(400).json({ error: 'Missing jobId or status' });
  }

  if (status === 'success') {
    console.log(`[Success] Job ${jobId} sent successfully.`);
  } else {
    console.error(`[Error] Job ${jobId} failed: ${error}`);
  }
  
  // In a production app, persist the status in a Database (PostgreSQL/MongoDB)
  res.status(200).json({ success: true });
});

app.listen(PORT, () => {
  console.log(`OTP Gateway Server running on port ${PORT}`);
});
