const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const redis = require('redis');
const cron = require('node-cron');
require('dotenv').config();

const app = express();

// --- 1. LIDHJA ME SUPABASE ---
const supabase = createClient(
    process.env.SUPABASE_URL, 
    process.env.SUPABASE_KEY
);

// Admin client (Me SERVICE ROLE key) për resetim fjalëkalimi
const supabaseAdmin = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// --- 2. LIDHJA ME REDIS CLOUD ---
const redisClient = redis.createClient({
    password: process.env.REDIS_PASSWORD,
    socket: {
        host: process.env.REDIS_HOST,
        port: process.env.REDIS_PORT
    }
});

redisClient.on('error', err => console.log('❌ Redis Cloud Error:', err));

// --- FUNKSIONI KRYESOR PËR RESETIMIN E SISTEMIT ---
const resetQueueSystem = async () => {
    const today = new Date().toISOString().split('T')[0];
    try {
        const keys = await redisClient.keys('*');
        const queueKeys = keys.filter(k => k.startsWith('queue:') || k.startsWith('ticket_count:') || k.startsWith('current:'));

        console.log(`🔍 [${new Date().toLocaleString()}] Gjetëm ${queueKeys.length} çelësa për reset:`, queueKeys);

        if (queueKeys.length > 0) {
            await redisClient.del(...queueKeys);
            console.log(`🧹 [${new Date().toLocaleString()}] Sistemi u resetua: Radhët filluan nga 0.`);
        } else {
            console.log(`✅ [${new Date().toLocaleString()}] Sistemi është i pastër, nuk kishte të dhëna për të fshirë.`);
        }

        await redisClient.set('last_reset_date', today);
        console.log(`📅 [${new Date().toLocaleString()}] Data e resetit u vendos në: ${today}`);
    } catch (err) {
        console.error('❌ Gabim gjatë resetimit:', err);
    }
};

(async () => {
    try {
        await redisClient.connect();
        console.log('🚀 Redis Cloud: I lidhur me sukses!');
    } catch (err) {
        console.error('❌ Nuk u lidh me Redis Cloud:', err);
    }
})();

// --- 3. ORARI AUTOMATIK (CRON JOB) ---
cron.schedule('1 0 0 * * *', () => {
    console.log('⏰ Mesnata! Duke pastruar radhët për ditën e re...');
    resetQueueSystem();
}, {
    scheduled: true,
    timezone: "Europe/Tirane" 
});

// --- 4. MIDDLEWARE ---
app.use(cors()); 
app.use(express.json()); 

// --- AUTH ROUTES ---

// Signup
app.post('/api/signup', async (req, res) => {
    const { email, password, fullName, department } = req.body;

    const { data: authData, error: authError } = await supabase.auth.signUp({
        email, 
        password, 
        options: { data: { fullName } }
    });

    if (authError) return res.status(400).json({ error: authError.message });

    if (authData.user) {
        const { error: profileError } = await supabase
            .from('profiles')
            .insert([
                { 
                    id: authData.user.id, 
                    full_name: fullName, 
                    role: 'nxenes',
                    email: email,
                    department: department || null
                }
            ]);

        if (profileError) {
            console.error('❌ Gabim në krijimin e profilit:', profileError.message);
        }
    }

    res.status(200).json({ message: "Llogaria u krijua!", data: authData });
});

// Login
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    console.log(`🔐 Login attempt: ${email}`);

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
        console.error('❌ Supabase login error:', error.message);
        return res.status(400).json({ error: error.message });
    }

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role, department, full_name')
        .eq('id', data.user.id)
        .single();

    if (profileError) {
        console.error('❌ Profile fetch error:', profileError.message);
    }

    res.status(200).json({ 
        session: data.session,
        user: {
            id: data.user.id,
            role: profile?.role || 'nxenes',
            department: profile?.department || null,
            full_name: profile?.full_name || data.user.user_metadata?.fullName || ''
        }
    });
});

// Forgot Password
app.post('/api/forgot-password', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: "Email-i është i detyrueshëm!" });

    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: 'http://localhost:5173/reset-password'
    });

    if (error) return res.status(400).json({ error: error.message });
    res.status(200).json({ message: "✅ Linku i resetimit u dërgua!", data });
});

// Reset Password (Admin Client)
app.post('/api/reset-password', async (req, res) => {
    const { newPassword, accessToken } = req.body;
    if (!newPassword || !accessToken) return res.status(400).json({ error: "Të dhëna të pakompletuara!" });

    try {
        const { data: { user }, error: userError } = await supabase.auth.getUser(accessToken);
        if (userError || !user) return res.status(400).json({ error: "Linku ka skaduar ose është i pavlefshëm!" });

        const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, { password: newPassword });
        if (error) return res.status(400).json({ error: error.message });
        res.status(200).json({ message: "✅ Fjalëkalimi u ndryshua me sukses!" });
    } catch (err) {
        res.status(500).json({ error: "Gabim i brendshëm i serverit." });
    }
});

// Alias for Update Password
app.post('/api/update-password', async (req, res) => {
    const { new_password, access_token } = req.body;
    if (!new_password || !access_token) return res.status(400).json({ error: "Të dhëna të pakompletuara!" });

    try {
        const { data: { user }, error: userError } = await supabase.auth.getUser(access_token);
        if (userError || !user) return res.status(400).json({ error: "Token-i ka skaduar!" });

        const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, { password: new_password });
        if (error) return res.status(400).json({ error: error.message });
        res.status(200).json({ message: "✅ Fjalëkalimi u ndryshua!" });
    } catch (err) {
        res.status(500).json({ error: 'Gabim serveri.' });
    }
});

// --- USER MANAGEMENT ---

app.get('/api/users/:id', async (req, res) => {
    const { id } = req.params;
    const { data, error } = await supabase.from('profiles').select('*').eq('id', id).single();
    if (error) return res.status(400).json({ error: error.message });
    res.status(200).json(data);
});

app.get('/api/users', async (req, res) => {
    const { data, error } = await supabase.from('profiles').select('*').order('full_name');
    if (error) return res.status(400).json({ error: error.message });
    res.status(200).json(data);
});

app.put('/api/update-user-role', async (req, res) => {
    const { userId, role, department } = req.body;
    const { error } = await supabase.from('profiles').update({ role, department }).eq('id', userId);
    if (error) return res.status(400).json({ error: error.message });
    res.status(200).json({ message: "Përditësimi u krye!" });
});

// --- STUDENT LOGIC (TICKETS) ---

app.post('/api/generate-ticket', async (req, res) => {
    const { studentName, counterName } = req.body;
    const today = new Date().toISOString().split('T')[0];

    try {
        const lastResetDate = await redisClient.get('last_reset_date');
        if (lastResetDate !== today) {
            await resetQueueSystem();
        }

        const ticketNum = await redisClient.incr(`ticket_count:${counterName}`);
        const ticketId = `${counterName.charAt(0).toUpperCase()}-${ticketNum}`;

        const studentData = {
            id: Date.now().toString(),
            studentName,
            ticketNumber: ticketId,
            timestamp: new Date().toISOString()
        };

        await redisClient.rPush(`queue:${counterName}`, JSON.stringify(studentData));
        res.status(200).json(studentData);
    } catch (err) {
        res.status(500).json({ error: "Dështoi gjenerimi i biletës" });
    }
});

app.post('/api/cancel-ticket', async (req, res) => {
    const { ticketNumber, counterName, studentName } = req.body;
    try {
        const queue = await redisClient.lRange(`queue:${counterName}`, 0, -1);
        let foundStudent = null;

        for (const item of queue) {
            const parsed = JSON.parse(item);
            if (parsed.ticketNumber === ticketNumber) {
                foundStudent = parsed;
                await redisClient.lRem(`queue:${counterName}`, 1, item);
                break;
            }
        }

        const historyData = {
            student_name: foundStudent?.studentName || studentName || 'Nxënës',
            ticket_number: ticketNumber,
            counter_name: counterName,
            status: 'cancelled',
            completed_at: new Date()
        };

        const { error } = await supabase.from('history').insert([historyData]);
        if (error) {
            if (error.message.toLowerCase().includes('status') || error.code === '42703') {
                const { status: _, ...basicData } = historyData;
                await supabase.from('history').insert([basicData]);
            }
        }

        res.status(200).json({ message: "Bileta u anulua!" });
    } catch (err) {
        res.status(500).json({ error: "Gabim gjatë anulimit" });
    }
});

// --- QUEUE LOGIC (STAFF ACTIONS) ---

app.get('/api/queue-status/:counterName', async (req, res) => {
    const { counterName } = req.params;
    try {
        const count = await redisClient.lLen(`queue:${counterName}`);
        res.status(200).json({ count });
    } catch (err) {
        res.status(500).json({ error: "Gabim në Redis" });
    }
});

app.post('/api/call-next', async (req, res) => {
    const { counterName } = req.body;
    try {
        const studentData = await redisClient.lPop(`queue:${counterName}`);
        if (!studentData) return res.status(200).json({ student: null });

        await redisClient.set(`current:${counterName}`, studentData);
        res.status(200).json({ student: JSON.parse(studentData) });
    } catch (err) {
        res.status(500).json({ error: "Gabim gjatë thirrjes" });
    }
});

app.post('/api/finish-student', async (req, res) => {
    try {
        const { studentName, ticketNumber, counterName, status } = req.body;

        if (!studentName || !ticketNumber || !counterName) {
            return res.status(400).json({ error: "Të dhëna të pakompletuara" });
        }

        const historyData = { 
            student_name: studentName, 
            ticket_number: ticketNumber, 
            counter_name: counterName,
            status: status || 'completed',
            completed_at: new Date() 
        };

        const { error } = await supabase.from('history').insert([historyData]);

        if (error) {
            const isStatusError = error.message.toLowerCase().includes('status') || 
                                error.message.toLowerCase().includes('schema cache') || 
                                error.code === '42703';

            if (isStatusError) {
                const { status: _, ...basicData } = historyData;
                const { error: retryError } = await supabase.from('history').insert([basicData]);
                if (retryError) return res.status(400).json({ error: retryError.message });
            } else {
                return res.status(400).json({ error: error.message });
            }
        }

        await redisClient.del(`current:${counterName}`);
        res.status(200).json({ message: "U arkivua!" });
    } catch (err) {
        res.status(500).json({ error: "Gabim serveri" });
    }
});

app.get('/api/public-display', async (req, res) => {
    try {
        const { data: counters, error } = await supabase.from('counters').select('*').order('name');
        if (error) return res.status(400).json({ error: error.message });

        let displayData = [];
        for (let counter of counters) {
            const currentData = await redisClient.get(`current:${counter.name}`);
            displayData.push({
                counterName: counter.name,
                currentStudent: currentData ? JSON.parse(currentData) : null
            });
        }
        res.status(200).json(displayData);
    } catch (err) {
        res.status(500).json({ error: "Gabim serveri" });
    }
});

// --- ADMIN & COUNTERS ---

app.get('/api/counters', async (req, res) => {
    const { data, error } = await supabase.from('counters').select('*').order('name');
    if (error) return res.status(400).json({ error: error.message });
    res.status(200).json(data);
});

app.post('/api/counters', async (req, res) => {
    const { name } = req.body;
    const { data, error } = await supabase.from('counters').insert([{ name }]).select();
    if (error) return res.status(400).json({ error: error.message });

    await redisClient.set(`ticket_count:${name}`, 0);
    res.status(200).json({ message: "U shtua!" });
});

app.delete('/api/counters/:id', async (req, res) => {
    const { id } = req.params;
    const { data: counter } = await supabase.from('counters').select('name').eq('id', id).single();
    if (counter) {
        await redisClient.del(`queue:${counter.name}`);
        await redisClient.del(`ticket_count:${counter.name}`);
        await redisClient.del(`current:${counter.name}`);
    }
    await supabase.from('counters').delete().eq('id', id);
    res.status(200).json({ message: "U fshi!" });
});

app.get('/api/history', async (req, res) => {
    const { date } = req.query; 
    const { data, error } = await supabase
        .from('history')
        .select('*')
        .gte('completed_at', `${date}T00:00:00`)
        .lte('completed_at', `${date}T23:59:59`)
        .order('completed_at', { ascending: false });

    if (error) return res.status(400).json({ error: error.message });
    res.status(200).json(data);
});

// --- DEBUG & ADDITIONAL ---

app.get('/api/ticket-status/:ticketNumber', async (req, res) => {
    const { ticketNumber } = req.params;
    try {
        const { data, error } = await supabase
            .from('history')
            .select('status')
            .eq('ticket_number', ticketNumber)
            .order('completed_at', { ascending: false })
            .limit(1)
            .single();

        if (error) return res.status(404).json({ error: "Bileta nuk u gjend" });
        res.status(200).json(data);
    } catch (err) {
        res.status(500).json({ error: "Gabim serveri" });
    }
});

app.post('/api/reset-now', async (req, res) => {
    try {
        await resetQueueSystem();
        res.status(200).json({ message: '✅ Reset u krye.' });
    } catch (err) {
        res.status(500).json({ error: 'Dështoi reseti.' });
    }
});

app.get('/api/debug-redis', async (req, res) => {
    try {
        const allKeys = await redisClient.keys('*');
        res.status(200).json({ allKeysCount: allKeys.length, keys: allKeys });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/_routes', (req, res) => {
    const routes = [];
    app._router.stack.forEach(mw => {
        if (mw.route && mw.route.path) {
            routes.push({ path: mw.route.path, methods: Object.keys(mw.route.methods).join(',') });
        }
    });
    res.status(200).json(routes);
});

// --- START SERVER ---
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Serveri hapur në portin ${PORT}`);
});
