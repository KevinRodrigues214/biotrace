const mongoose = require('mongoose');

const profileSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        unique: true
    },
    age: {
        type: Number,
        required: true,
        min: 14
    },
    gender: {
        type: String,
        enum: ['male', 'female', 'other', 'prefer-not-to-say'],
        required: true
    },
    goalType: {
        type: String,
        enum: ['loss', 'gain', 'maintenance'],
        default: null
    },
    height: {
        type: Number,
        required: true,
        min: 50
    },
    activityLevel: {
        type: String,
        enum: ['sedentary', 'light', 'moderate', 'high', 'very-high'],
        default: 'sedentary'
    },
    weight: {
        type: Number,
        required: true,
        min: 20
    }
}, { timestamps: true });

module.exports = mongoose.model('Profile', profileSchema);
