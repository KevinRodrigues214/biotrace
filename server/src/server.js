require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const authRoutes = require('./routes/auth');
const profileRoutes = require('./routes/profile');
const nutritionGoalRoutes = require('./routes/nutritionGoal');
const nutritionSummaryRoutes = require('./routes/nutritionSummary');
const mealRoutes = require('./routes/meal');
const workoutRoutes = require('./routes/workout');


const app = express();
const port = process.env.PORT || 3000;

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

app.use(cors({
    origin(origin, callback) {
        const isLocalDevelopmentOrigin = process.env.NODE_ENV !== 'production' &&
            /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '');
        if (!origin || allowedOrigins.includes(origin) || isLocalDevelopmentOrigin) {
            callback(null, true);
            return;
        }
        callback(new Error('Origin not allowed by CORS'));
    }
}));
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'BioTrace API'
  });
});

app.use('/api/auth', authRoutes);
app.use('/api', profileRoutes);
app.use('/api', nutritionGoalRoutes);
app.use('/api', nutritionSummaryRoutes);
app.use('/api', mealRoutes);
app.use('/api', workoutRoutes);

async function startServer() {
  try {
    await mongoose.connect(process.env.MONGODB_URI);

    console.log('MongoDB connected successfully');

    app.listen(port, () => {
      console.log(`BioTrace API running at http://localhost:${port}`);
    });
  } catch (error) {
    console.error('MongoDB connection failed:', error.message);
    process.exit(1);
  }
}

startServer();