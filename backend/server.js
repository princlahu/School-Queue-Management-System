require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const { createClient: createRedisClient } = require('redis');
const cron = require('node-cron');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Supabase Clients
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
const supabaseAdmin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// Redis Client
const redis = createRedisClient({
    password: process.env.REDIS_PASSWORD,
    socket: {
        host: process.env.REDIS_HOST,
        port: process.env.REDIS_PORT
    }
});

redis.on('error', (err) => console.log('Redis Client Error', err));
redis.connect().then(() => console.log('Connected to Redis Cloud')).catch(console.error);

// Helper: Reset System Logic
const resetQueueSystem = async () => {
    try {
        console.log('Po kryhet reseti i sistemit të rradhëve...');
        const keys = await redis.keys('*');
        const keysToDelete = keys.filter(key => 
            key.startsWith('queue:') || 
            key.startsWith('current:') || 
            key.startsWith('ticket_count:')
        );
        
        if (keysToDelete.length > 0) {
            await redis.del(keysToDelete);
        }
        
        const today = new Date().toISOString().split('T')[0];
        await redis.set('last_reset_date', today);
        
        console.log(`Sistemi u resetua me sukses për datën: ${today}`);
        return { success: true, date: today };
    } catch (error) {
        console.error('Gabim gjatë resetit:', error);
        return { success: false, error: error.message };
    }
};

// CRON JOB: Daily at 00:00:01
cron.schedule('1 0 0 * * *', async () => {
    await resetQueueSystem();
}, {
    timezone: "Europe/Tirane"
});

// I - AUTORIZIMET (AUTH)

// 1. Signup
app.post('/api/signup', async (req, res) => {
    const { email, password, fullName, department } = req.body;
    const { data, error } = await supabase.auth.signUp({ email, password });
    
    if (error) return res.status(400).json({ error: error.message });
    
    // Insert profile
    const { error: profileError } = await supabase.from('profiles').insert({
        id: data.user.id,
        full_name: fullName,
        role: 'nxenes',
        email: email,
        department: department
    });
    
    if (profileError) return res.status(400).json({ error: profileError.message });
    res.json({ message: 'Signup i suksesshëm', user: data.user });
});

// 2. Login
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    
    if (error) return res.status(401).json({ error: error.message });
    
    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role, department, full_name')
        .eq('id', data.user.id)
        .single();
        
    if (profileError) return res.status(400).json({ error: profileError.message });
    res.json({ ...data, profile });
});

// 3. Forgot Password
app.post('/api/forgot-password', async (req, res) => {
    const { email } = req.body;
    const { error } = await supabase.auth.resetPasswordForEmail(email);
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Email-i për resetim u dërgua me sukses' });
});

// 4. Update Password (Reset)
app.post('/api/update-password', async (req, res) => {
    const { accessToken, newPassword } = req.body;
    
    const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError) return res.status(401).json({ error: userError.message });
    
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userData.user.id, {
        password: newPassword
    });
    
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Fjalëkalimi u përditësua me sukses' });
});

// II - MENAXHIMI NXËNËSVE (TIKETAT)

// 5. Generate Ticket
app.post('/api/generate-ticket', async (req, res) => {
    const { studentName, counterName } = req.body;
    
    // Check for daily reset
    const lastReset = await redis.get('last_reset_date');
    const today = new Date().toISOString().split('T')[0];
    
    if (lastReset !== today) {
        await resetQueueSystem();
    }
    
    const count = await redis.incr(`ticket_count:${counterName}`);
    const ticketNumber = `S-${count}`;
    const ticketData = JSON.stringify({ studentName, ticketNumber, counterName, createdAt: new Date() });
    
    await redis.rPush(`queue:${counterName}`, ticketData);
    res.json({ ticketNumber, counterName });
});

// 6. Cancel Ticket
app.post('/api/cancel-ticket', async (req, res) => {
    const { ticketNumber, counterName } = req.body;
    
    const queue = await redis.lRange(`queue:${counterName}`, 0, -1);
    const studentData = queue.find(item => JSON.parse(item).ticketNumber === ticketNumber);
    
    if (studentData) {
        await redis.lRem(`queue:${counterName}`, 1, studentData);
        const parsed = JSON.parse(studentData);
        
        try {
            await supabase.from('history').insert({
                student_name: parsed.studentName,
                ticket_number: parsed.ticketNumber,
                counter_name: counterName,
                status: 'cancelled',
                completed_at: new Date()
            });
        } catch (err) {
            // Fallback nese nuk egziston kolona status
            await supabase.from('history').insert({
                student_name: parsed.studentName,
                ticket_number: parsed.ticketNumber,
                counter_name: counterName,
                completed_at: new Date()
            });
        }
        return res.json({ message: 'Tiketa u anulua' });
    }
    res.status(404).json({ error: 'Tiketa nuk u gjet' });
});

// III - MENAXHIMI I PUNONJËSVE & PUBLIC TV

// 7. Queue Status
app.get('/api/queue-status/:counterName', async (req, res) => {
    const count = await redis.lLen(`queue:${req.params.counterName}`);
    res.json({ count });
});

// 8. Call Next
app.post('/api/call-next', async (req, res) => {
    const { counterName } = req.body;
    const nextStudent = await redis.lPop(`queue:${counterName}`);
    
    if (nextStudent) {
        await redis.set(`current:${counterName}`, nextStudent);
        return res.json(JSON.parse(nextStudent));
    }
    res.status(404).json({ message: 'Nuk ka nxënës në rradhë' });
});

// 9. Finish Student
app.post('/api/finish-student', async (req, res) => {
    const { counterName } = req.body;
    const currentData = await redis.get(`current:${counterName}`);
    
    if (currentData) {
        await redis.del(`current:${counterName}`);
        const parsed = JSON.parse(currentData);
        
        try {
            await supabase.from('history').insert({
                student_name: parsed.studentName,
                ticket_number: parsed.ticketNumber,
                counter_name: counterName,
                status: 'completed',
                completed_at: new Date()
            });
        } catch (err) {
            // Fallback nese nuk egziston kolona status
            await supabase.from('history').insert({
                student_name: parsed.studentName,
                ticket_number: parsed.ticketNumber,
                counter_name: counterName,
                completed_at: new Date()
            });
        }
        return res.json({ message: 'Shërbimi përfundoi' });
    }
    res.status(404).json({ error: 'Nuk ka person momental në këtë sportel' });
});

// 10. Public Display
app.get('/api/public-display', async (req, res) => {
    const { data: counters } = await supabase.from('counters').select('*');
    const displayData = [];
    
    for (const counter of counters) {
        const current = await redis.get(`current:${counter.name}`);
        if (current) {
            displayData.push({
                counterName: counter.name,
                currentStudent: JSON.parse(current)
            });
        } else {
            displayData.push({
                counterName: counter.name,
                currentStudent: null
            });
        }
    }
    res.json(displayData);
});

// IV - ADMINISTRIMI SUPREM

// 11. Users Management
app.get('/api/users', async (req, res) => {
    const { data, error } = await supabase.from('profiles').select('*').order('full_name');
    if (error) return res.status(400).json({ error: error.message });
    res.json(data);
});

app.put('/api/update-user-role', async (req, res) => {
    const { userId, role, department } = req.body;
    let updateFields = { role };
    if (role === 'staf-admin' && department) {
        updateFields.department = department;
    }
    const { data, error } = await supabase.from('profiles').update(updateFields).eq('id', userId);
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Roli u përditësua' });
});

// 12. Counters CRUD
app.get('/api/counters', async (req, res) => {
    const { data } = await supabase.from('counters').select('*');
    res.json(data);
});

app.post('/api/counters', async (req, res) => {
    const { name } = req.body;
    const { data, error } = await supabase.from('counters').insert({ name }).select();
    if (error) return res.status(400).json({ error: error.message });
    res.json(data[0]);
});

app.delete('/api/counters/:id', async (req, res) => {
    // Merr emrin para se ta fshijsh per te flush-uar Redis
    const { data: counter } = await supabase.from('counters').select('name').eq('id', req.params.id).single();
    
    if (counter) {
        await redis.del(`queue:${counter.name}`);
        await redis.del(`ticket_count:${counter.name}`);
        await redis.del(`current:${counter.name}`);
    }
    
    const { error } = await supabase.from('counters').delete().eq('id', req.params.id);
    if (error) return res.status(400).json({ error: error.message });
    res.json({ message: 'Sporteli u fshi dhe data në Redis u pastrua' });
});

// 13. History
app.get('/api/history', async (req, res) => {
    const { date } = req.query; // YYYY-MM-DD
    if (!date) return res.status(400).json({ error: 'Data është e detyrueshme' });
    
    const start = `${date}T00:00:00Z`;
    const end = `${date}T23:59:59Z`;
    
    const { data, error } = await supabase
        .from('history')
        .select('*')
        .gte('completed_at', start)
        .lte('completed_at', end);
        
    if (error) return res.status(400).json({ error: error.message });
    res.json(data);
});

// 14. Debug Redis
app.get('/api/debug-redis', async (req, res) => {
    const keys = await redis.keys('*');
    res.json({ keys });
});

// 15. Reset Now
app.post('/api/reset-now', async (req, res) => {
    const result = await resetQueueSystem();
    if (result.success) {
        res.json(result);
    } else {
        res.status(500).json(result);
    }
});

// START SERVER
app.listen(PORT, () => {
    console.log(`Serveri po dëgjon në portin ${PORT}`);
});
