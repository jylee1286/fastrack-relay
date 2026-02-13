const { WebSocketServer } = require('ws');
const http = require('http');

const PORT = process.env.PORT || 3001;

// Simple HTTP server for health checks
const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', rooms: Object.keys(rooms).length }));
    } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Fastrack Relay Server');
    }
});

const wss = new WebSocketServer({ server });

// Room management
const rooms = {}; // roomCode -> { host: ws, guest: ws }

function cleanupRoom(code) {
    if (rooms[code]) {
        console.log(`Room ${code} cleaned up`);
        delete rooms[code];
    }
}

wss.on('connection', (ws) => {
    let myRoom = null;
    let myRole = null;
    
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    
    ws.on('message', (raw) => {
        let msg;
        try {
            msg = JSON.parse(raw);
        } catch (e) {
            return;
        }
        
        switch (msg.action) {
            case 'create': {
                // Generate room code
                const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
                let code = '';
                for (let i = 0; i < 6; i++) {
                    code += chars.charAt(Math.floor(Math.random() * chars.length));
                }
                
                // Ensure unique
                while (rooms[code]) {
                    code = '';
                    for (let i = 0; i < 6; i++) {
                        code += chars.charAt(Math.floor(Math.random() * chars.length));
                    }
                }
                
                rooms[code] = { host: ws, guest: null };
                myRoom = code;
                myRole = 'host';
                
                ws.send(JSON.stringify({ action: 'created', roomCode: code }));
                console.log(`Room ${code} created`);
                break;
            }
            
            case 'join': {
                const code = (msg.roomCode || '').toUpperCase().trim();
                
                if (!rooms[code]) {
                    ws.send(JSON.stringify({ action: 'error', message: 'Room not found. Check the code and try again.' }));
                    return;
                }
                
                if (rooms[code].guest) {
                    ws.send(JSON.stringify({ action: 'error', message: 'Room is full.' }));
                    return;
                }
                
                rooms[code].guest = ws;
                myRoom = code;
                myRole = 'guest';
                
                // Notify both players
                ws.send(JSON.stringify({ action: 'joined', roomCode: code, role: 'guest' }));
                if (rooms[code].host && rooms[code].host.readyState === 1) {
                    rooms[code].host.send(JSON.stringify({ action: 'opponent_joined' }));
                }
                
                console.log(`Room ${code}: guest joined`);
                break;
            }
            
            case 'relay': {
                // Forward game data to the other player
                if (!myRoom || !rooms[myRoom]) return;
                
                const room = rooms[myRoom];
                const target = myRole === 'host' ? room.guest : room.host;
                
                if (target && target.readyState === 1) {
                    target.send(JSON.stringify({ action: 'relay', data: msg.data }));
                }
                break;
            }
            
            case 'leave': {
                if (myRoom && rooms[myRoom]) {
                    const room = rooms[myRoom];
                    const target = myRole === 'host' ? room.guest : room.host;
                    if (target && target.readyState === 1) {
                        target.send(JSON.stringify({ action: 'opponent_left' }));
                    }
                    cleanupRoom(myRoom);
                }
                myRoom = null;
                myRole = null;
                break;
            }
        }
    });
    
    ws.on('close', () => {
        if (myRoom && rooms[myRoom]) {
            const room = rooms[myRoom];
            const target = myRole === 'host' ? room.guest : room.host;
            if (target && target.readyState === 1) {
                target.send(JSON.stringify({ action: 'opponent_left' }));
            }
            cleanupRoom(myRoom);
        }
    });
    
    ws.on('error', () => {
        if (myRoom) cleanupRoom(myRoom);
    });
});

// Heartbeat to detect dead connections
const heartbeat = setInterval(() => {
    wss.clients.forEach((ws) => {
        if (!ws.isAlive) {
            ws.terminate();
            return;
        }
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

// Clean up stale rooms every 5 minutes
setInterval(() => {
    for (const [code, room] of Object.entries(rooms)) {
        const hostDead = !room.host || room.host.readyState !== 1;
        const guestDead = !room.guest || room.guest.readyState !== 1;
        if (hostDead && guestDead) {
            cleanupRoom(code);
        }
    }
}, 300000);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
    console.log(`Fastrack relay server running on port ${PORT}`);
});
