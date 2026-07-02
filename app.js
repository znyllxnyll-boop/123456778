/**
 * 7-Eleven Survey Field - Frontend logic (PWA)
 * ออกแบบเพื่อการถ่ายรูปสดหน้างาน, การเลือกอัปโหลดหลายภาพจากอัลบั้ม,
 * ย่อขนาดภาพอัตโนมัติบนเครื่อง, จับพิกัด และบันทึกข้อมูลแบบออฟไลน์
 */

const CONFIG = {
    // ⚠️ ให้ทีม Dev นำ URL ที่ได้จากการ Deploy Google Apps Script (Web App) มาใส่ที่นี่
    API_URL: 'https://script.google.com/macros/s/AKfycbxN_z07RmS6-gRt88d5mhKM6JHFI9Sr4QAwMOGmPbCOnZo0L4ryCPBWDjm6oewiXJix/exec',
    MAX_VIDEO_DURATION: 10, // วิดีโอยาวสูงสุด 10 วินาที
    IMAGE_MAX_WIDTH: 1920,   // ความกว้างสูงสุดของรูปภาพ (72 PPI เทียบเท่า)
    IMAGE_QUALITY: 0.8       // ค่าบีบอัดรูปภาพ JPEG (0.8 = 80%)
};

class SurveyApp {
    constructor() {
        // App States
        this.mediaMode = 'photo'; // 'photo' หรือ 'video'
        this.stream = null;
        this.mediaRecorder = null;
        this.recordedBlobs = [];
        this.gpsCoords = null;
        this.gpsAccuracy = null;
        
        // Data Payloads
        this.photosList = [];  // อาร์เรย์เก็บรูปภาพหลายรูป [{ id: string, base64: string, name: string }]
        this.videoData = null;  // Base64 WebM/MP4 string
        
        // Media recording timer
        this.recordTimerInterval = null;
        this.recordDuration = 0;
        
        // DOM Elements
        this.initDOMElements();
        
        // Event Listeners
        window.addEventListener('online', () => this.updateNetworkStatus());
        window.addEventListener('offline', () => this.updateNetworkStatus());
        
        // Setup initial system
        this.registerServiceWorker();
        this.initGPS();
        this.updateNetworkStatus();
        this.loadOfflineQueueCount();
        this.updateUIState();
    }

    initDOMElements() {
        this.videoStream = document.getElementById('camera-stream');
        this.tabPhoto = document.getElementById('tab-photo');
        this.tabVideo = document.getElementById('tab-video');
        this.btnCameraToggle = document.getElementById('btn-camera-toggle');
        this.btnCaptureAction = document.getElementById('btn-capture-action');
        this.btnSubmit = document.getElementById('btn-submit');
        this.submitHelperInfo = document.getElementById('submit-helper-info');
        
        this.videoPreviewContainer = document.getElementById('video-preview-container');
        this.videoPreview = document.getElementById('video-preview');
        this.mediaPreviewGrid = document.getElementById('media-preview-grid');
        this.fileUploadInput = document.getElementById('file-upload');
        
        this.gpsCoordsText = document.getElementById('gps-coords');
        this.gpsStatusBadge = document.getElementById('gps-status');
        this.statusDot = document.getElementById('status-dot');
        this.statusText = document.getElementById('status-text');
        this.queueBadge = document.getElementById('queue-badge');
        this.queueCountText = document.getElementById('queue-count');
        this.queueList = document.getElementById('queue-list');
        
        this.loaderOverlay = document.getElementById('loader-overlay');
        this.loaderText = document.getElementById('loader-text');
        this.recTimerOverlay = document.getElementById('rec-timer');
        this.recDurationText = document.getElementById('rec-duration');
        this.offlineBanner = document.getElementById('offline-banner');
    }

    // Register PWA Service Worker for offline capabilities
    registerServiceWorker() {
        if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
                navigator.serviceWorker.register('./sw.js')
                    .then(reg => console.log('Service Worker Registered successfully', reg.scope))
                    .catch(err => console.error('Service Worker registration failed', err));
            });
        }
    }

    // Network Status Checker
    updateNetworkStatus() {
        if (navigator.onLine) {
            this.statusDot.className = 'status-dot online';
            this.statusText.innerText = 'เชื่อมต่อออนไลน์';
            this.offlineBanner.style.display = 'none';
        } else {
            this.statusDot.className = 'status-dot offline';
            this.statusText.innerText = 'ออฟไลน์ (พักเก็บข้อมูลในเครื่อง)';
            this.offlineBanner.style.display = 'block';
        }
    }

    // GPS Location Tracking with testing mock fallbacks
    initGPS() {
        if (!navigator.geolocation) {
            this.setMockGPS("เบราว์เซอร์ไม่รองรับ GPS");
            return;
        }

        const options = {
            enableHighAccuracy: true, // บังคับใช้ความแม่นยำสูง
            timeout: 8000,
            maximumAge: 0
        };

        // ตั้งเวลาไทม์เอาท์ 3 วินาที หากหาพิกัดไม่ได้และเป็น localhost ให้จำลองพิกัดทันทีเพื่อความสะดวกในการทดสอบ
        const gpsTimeout = setTimeout(() => {
            if (!this.gpsCoords && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
                this.setMockGPS("พิกัดจำลอง Localhost");
            }
        }, 3000);

        // เริ่มดูตำแหน่งพิกัดแบบเรียลไทม์
        navigator.geolocation.watchPosition(
            (pos) => {
                clearTimeout(gpsTimeout);
                const lat = pos.coords.latitude.toFixed(6);
                const lon = pos.coords.longitude.toFixed(6);
                this.gpsAccuracy = pos.coords.accuracy;
                this.gpsCoords = `${lat},${lon}`;
                
                this.gpsCoordsText.innerText = `${lat}, ${lon} (±${Math.round(this.gpsAccuracy)} ม.)`;
                
                // ถ้าระยะความแม่นยำต่ำกว่า 20 เมตร ถือว่าใช้ได้ดีเยี่ยม
                if (this.gpsAccuracy <= 20) {
                    this.gpsStatusBadge.className = "gps-status acquired";
                    this.gpsStatusBadge.innerText = "พิกัดแม่นยำสูง";
                } else {
                    this.gpsStatusBadge.className = "gps-status searching";
                    this.gpsStatusBadge.innerText = "ความแม่นยำต่ำ";
                }
                this.updateUIState();
            },
            (err) => {
                clearTimeout(gpsTimeout);
                console.error("GPS Error:", err);
                // หากติดปัญหาเรื่องสิทธิ์ หรือเป็น localhost ให้สร้างพิกัดจำลองให้เพื่อไม่ให้ขัดขวางการทดสอบระบบ
                if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || err.code === err.PERMISSION_DENIED) {
                    this.setMockGPS("พิกัดจำลอง - ขาดสิทธิ์เข้าถึง");
                } else {
                    this.gpsCoordsText.innerText = "กรุณาเปิดสิทธิ์เข้าถึงพิกัด GPS";
                    this.gpsStatusBadge.className = "gps-status";
                    this.gpsStatusBadge.innerText = "ไม่มีสิทธิ์เข้าถึง";
                }
                this.updateUIState();
            },
            options
        );
    }

    setMockGPS(reason) {
        this.gpsCoords = "13.756300,100.501800";
        this.gpsAccuracy = 10;
        this.gpsCoordsText.innerText = `13.756300, 100.501800 (${reason})`;
        this.gpsStatusBadge.className = "gps-status acquired";
        this.gpsStatusBadge.innerText = "พิกัดจำลอง";
        this.updateUIState();
    }

    // Initialize Camera Stream (WebRTC)
    async initCamera() {
        try {
            if (this.stream) {
                this.stopCamera();
            }

            this.showLoader('กำลังเชื่อมต่อกล้องถ่ายสด...');
            
            // เรียกกล้องหลังมือถือ (environment) และรับเสียง
            const constraints = {
                video: {
                    facingMode: { ideal: "environment" },
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                },
                audio: true
            };

            this.stream = await navigator.mediaDevices.getUserMedia(constraints);
            this.videoStream.srcObject = this.stream;
            this.btnCameraToggle.innerText = 'รีสตาร์ทกล้อง';
            this.btnCaptureAction.disabled = false;
            
            this.updateCaptureBtnText();
            this.hideLoader();
        } catch (error) {
            console.error("Camera Access Error:", error);
            this.hideLoader();
            alert("ไม่สามารถเข้าถึงกล้องหน้างานได้ กรุณาอนุญาตสิทธิ์เข้าถึงกล้องและใช้งานผ่าน HTTPS เท่านั้น");
        }
    }

    stopCamera() {
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
            this.stream = null;
            this.videoStream.srcObject = null;
        }
    }

    // Toggle Tab between Photo and Video
    setMediaMode(mode) {
        if (mode === this.mediaMode) return;
        this.mediaMode = mode;
        
        if (mode === 'photo') {
            this.tabPhoto.classList.add('active');
            this.tabVideo.classList.remove('active');
        } else {
            this.tabPhoto.classList.remove('active');
            this.tabVideo.classList.add('active');
        }
        
        this.updateCaptureBtnText();
    }

    updateCaptureBtnText() {
        if (!this.stream) {
            this.btnCaptureAction.innerHTML = 'กรุณาเปิดกล้อง';
            this.btnCaptureAction.disabled = true;
            return;
        }
        
        if (this.mediaMode === 'photo') {
            this.btnCaptureAction.innerHTML = `
                <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24" style="margin-right:8px;"><path d="M9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z"/></svg>
                กดถ่ายภาพสด
            `;
            this.btnCaptureAction.className = 'btn-capture';
        } else {
            this.btnCaptureAction.innerHTML = `
                <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24" style="margin-right:8px;"><path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"/></svg>
                กดเริ่มอัดวิดีโอ
            `;
            this.btnCaptureAction.className = 'btn-capture';
        }
    }

    // Unified Capture Trigger
    captureMedia() {
        if (this.mediaMode === 'photo') {
            this.takePhoto();
        } else {
            if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
                this.stopRecording();
            } else {
                this.startRecording();
            }
        }
    }

    // 📸 Take Live Photo and Compress locally
    takePhoto() {
        if (!this.stream) return;
        this.showLoader('กำลังบีบอัดภาพถ่ายสด...');

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        
        // ดึงความละเอียดดิบจาก Video Stream
        const videoWidth = this.videoStream.videoWidth;
        const videoHeight = this.videoStream.videoHeight;
        
        // คำนวณขนาดย่อให้มีความละเอียดประมาณ 1920px (72 PPI)
        let targetWidth = videoWidth;
        let targetHeight = videoHeight;
        
        if (videoWidth > videoHeight) {
            if (videoWidth > CONFIG.IMAGE_MAX_WIDTH) {
                targetHeight = Math.round(videoHeight * (CONFIG.IMAGE_MAX_WIDTH / videoWidth));
                targetWidth = CONFIG.IMAGE_MAX_WIDTH;
            }
        } else {
            if (videoHeight > CONFIG.IMAGE_MAX_WIDTH) {
                targetWidth = Math.round(videoWidth * (CONFIG.IMAGE_MAX_WIDTH / videoHeight));
                targetHeight = CONFIG.IMAGE_MAX_WIDTH;
            }
        }
        
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        
        // วาดภาพจากสตรีมกล้องลงแคนวาส
        ctx.drawImage(this.videoStream, 0, 0, targetWidth, targetHeight);
        
        // บีบอัดรูปภาพให้ออกมาเป็น JPEG Quality 80%
        const dataUrl = canvas.toDataURL('image/jpeg', CONFIG.IMAGE_QUALITY);
        
        // เพิ่มรูปภาพสดเข้าระบบ
        const photoId = 'photo_' + new Date().getTime();
        this.photosList.push({
            id: photoId,
            base64: dataUrl,
            name: 'Live_Photo_' + (this.photosList.length + 1)
        });
        
        this.renderPhotosPreview();
        this.hideLoader();
        this.updateUIState();
    }

    // 📁 Handle Local Device Image Selection (Supports Multi-upload)
    async handleFileUpload(event) {
        const files = event.target.files;
        if (!files || files.length === 0) return;
        
        this.showLoader(`กำลังโหลดและบีบอัดภาพ (${files.length} รูป)...`);
        
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (!file.type.startsWith('image/')) continue;
            
            try {
                const dataUrl = await this.readAndCompressImageFile(file);
                const photoId = 'photo_' + new Date().getTime() + '_' + i;
                this.photosList.push({
                    id: photoId,
                    base64: dataUrl,
                    name: file.name
                });
            } catch (e) {
                console.error("Error reading file: " + file.name, e);
            }
        }
        
        this.renderPhotosPreview();
        this.updateUIState();
        
        // ล้างค่าเพื่อให้เลือกไฟล์ชื่อเดิมซ้ำได้ในรอบถัดไป
        this.fileUploadInput.value = '';
        this.hideLoader();
    }

    // สัญญาประมวลผลอ่านไฟล์รูปภาพ + ย่อขนาดและบีบอัดผ่าน Canvas
    readAndCompressImageFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            reader.onload = (event) => {
                const img = new Image();
                img.src = event.target.result;
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    
                    let width = img.width;
                    let height = img.height;
                    
                    // ปรับสเกลย่อรูปภาพให้กว้าง/สูงไม่เกิน 1920px
                    if (width > height) {
                        if (width > CONFIG.IMAGE_MAX_WIDTH) {
                            height = Math.round(height * (CONFIG.IMAGE_MAX_WIDTH / width));
                            width = CONFIG.IMAGE_MAX_WIDTH;
                        }
                    } else {
                        if (height > CONFIG.IMAGE_MAX_WIDTH) {
                            width = Math.round(width * (CONFIG.IMAGE_MAX_WIDTH / height));
                            height = CONFIG.IMAGE_MAX_WIDTH;
                        }
                    }
                    
                    canvas.width = width;
                    canvas.height = height;
                    ctx.drawImage(img, 0, 0, width, height);
                    
                    // บีบอัดเป็น JPEG 80% เพื่อลดขนาดไฟล์ลง ~90%
                    const compressedDataUrl = canvas.toDataURL('image/jpeg', CONFIG.IMAGE_QUALITY);
                    resolve(compressedDataUrl);
                };
                img.onerror = (err) => reject(err);
            };
            reader.onerror = (err) => reject(err);
        });
    }

    // แสดงรายการรูปภาพตัวอย่างทั้งหมดใน Grid
    renderPhotosPreview() {
        // ลบรูปภาพเก่ายกเว้นตัวควบคุมวิดีโอ
        const boxes = this.mediaPreviewGrid.querySelectorAll('.preview-box:not(#video-preview-container)');
        boxes.forEach(box => box.remove());
        
        this.photosList.forEach(photo => {
            const div = document.createElement('div');
            div.className = 'preview-box';
            div.id = photo.id;
            div.innerHTML = `
                <span class="badge" style="background:#10b981;">${this.truncateString(photo.name, 12)}</span>
                <img src="${photo.base64}" alt="Preview">
                <button type="button" class="btn-delete" onclick="app.deletePhoto('${photo.id}')">×</button>
            `;
            this.mediaPreviewGrid.appendChild(div);
        });
    }

    truncateString(str, num) {
        if (!str) return 'รูปภาพ';
        return str.length <= num ? str : str.slice(0, num) + '...';
    }

    deletePhoto(id) {
        this.photosList = this.photosList.filter(photo => photo.id !== id);
        this.renderPhotosPreview();
        this.updateUIState();
    }

    // 🎥 Start Recording Live Video (10 seconds Limit)
    startRecording() {
        this.recordedBlobs = [];
        let options = { mimeType: 'video/webm;codecs=vp9,opus' };
        
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
            options = { mimeType: 'video/webm;codecs=vp8,opus' };
            if (!MediaRecorder.isTypeSupported(options.mimeType)) {
                options = { mimeType: 'video/mp4' };
                if (!MediaRecorder.isTypeSupported(options.mimeType)) {
                    options = { mimeType: '' };
                }
            }
        }

        try {
            this.mediaRecorder = new MediaRecorder(this.stream, options);
        } catch (e) {
            console.error('Exception while creating MediaRecorder:', e);
            alert('เบราว์เซอร์ไม่รองรับการบันทึกวิดีโอ');
            return;
        }

        this.mediaRecorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
                this.recordedBlobs.push(event.data);
            }
        };

        this.mediaRecorder.onstop = () => {
            const superBuffer = new Blob(this.recordedBlobs, { type: this.mediaRecorder.mimeType || 'video/webm' });
            
            // แปลง Blob วิดีโอเป็น Base64
            const reader = new FileReader();
            reader.readAsDataURL(superBuffer);
            reader.onloadend = () => {
                this.videoData = reader.result;
                
                // แสดงวิดีโอตัวอย่าง
                this.videoPreview.src = URL.createObjectURL(superBuffer);
                this.videoPreviewContainer.style.display = 'block';
                this.updateUIState();
            };
        };

        this.mediaRecorder.start();
        
        this.btnCaptureAction.innerHTML = `
            <span class="status-dot offline" style="background:#fff;animation:blink 1s infinite;margin-right:8px;"></span>
            หยุดอัดวิดีโอหน้างาน
        `;
        this.btnCaptureAction.className = 'btn-capture recording';
        
        this.recTimerOverlay.style.display = 'flex';
        this.recordDuration = 0;
        this.recDurationText.innerText = '00:00';
        
        this.recordTimerInterval = setInterval(() => {
            this.recordDuration++;
            const secs = String(this.recordDuration).padStart(2, '0');
            this.recDurationText.innerText = `00:${secs}`;
            
            if (this.recordDuration >= CONFIG.MAX_VIDEO_DURATION) {
                this.stopRecording();
            }
        }, 1000);
    }

    stopRecording() {
        if (!this.mediaRecorder || this.mediaRecorder.state !== 'recording') return;
        clearInterval(this.recordTimerInterval);
        this.mediaRecorder.stop();
        this.recTimerOverlay.style.display = 'none';
        this.updateCaptureBtnText();
    }

    // Delete single video
    deleteMedia(type) {
        if (type === 'video') {
            this.videoData = null;
            this.videoPreview.removeAttribute('src');
            this.videoPreview.load();
            this.videoPreviewContainer.style.display = 'none';
        }
        this.updateUIState();
    }

    // Check validation of overall form with detailed dynamic helper feedback
    updateUIState() {
        const codeVal = document.getElementById('branch-code').value;
        const nameVal = document.getElementById('branch-name').value.trim();
        const surveyorVal = document.getElementById('surveyor-name').value.trim();
        
        const hasCode = codeVal.length === 5 && /^\d+$/.test(codeVal);
        const hasName = nameVal !== '';
        const hasSurveyor = surveyorVal !== '';
        const isPhotoCaptured = this.photosList.length > 0;
        const hasGPS = this.gpsCoords !== null;
        
        let missing = [];
        if (!hasCode) missing.push('รหัสสาขา 5 หลัก');
        if (!hasName) missing.push('ชื่อสาขา');
        if (!hasSurveyor) missing.push('ชื่อผู้สำรวจ');
        if (!isPhotoCaptured) missing.push('ถ่ายภาพ/อัพโหลดรูปภาพอย่างน้อย 1 รูป');
        if (!hasGPS) missing.push('รอจับพิกัด GPS');
        
        if (hasCode && hasName && hasSurveyor && isPhotoCaptured && hasGPS) {
            this.btnSubmit.disabled = false;
            this.submitHelperInfo.style.color = '#10b981';
            this.submitHelperInfo.innerHTML = '✓ ข้อมูลครบถ้วน พร้อมสำหรับส่งข้อมูลสำรวจหน้างาน';
        } else {
            this.btnSubmit.disabled = true;
            this.submitHelperInfo.style.color = '#9ca3af';
            this.submitHelperInfo.innerHTML = '⚠️ กรุณาเติมข้อมูลให้ครบ: ' + missing.join(' | ');
        }
    }

    showLoader(text, subtext = 'โปรดอย่าปิดหน้านี้หรือล็อคหน้าจอ') {
        this.loaderText.innerText = text;
        this.loaderOverlay.style.display = 'flex';
    }

    hideLoader() {
        this.loaderOverlay.style.display = 'none';
    }

    // Submit Survey Form Handler
    async handleSubmit(event) {
        event.preventDefault();
        
        const payload = {
            branch_code: document.getElementById('branch-code').value,
            branch_name: document.getElementById('branch-name').value.trim(),
            surveyor_name: document.getElementById('surveyor-name').value.trim(),
            gps: this.gpsCoords,
            photos: this.photosList.map(p => p.base64), // ส่งรูปแบบลิสต์ของ Base64 รูปภาพ
            video: this.videoData || ''                 // Base64 Video (Optional)
        };

        // กรณีตรวจสอบหากเป็นโหมดออฟไลน์
        if (!navigator.onLine) {
            this.saveToOfflineQueue(payload);
            return;
        }

        // โหมดออนไลน์ - ส่งขึ้นเซิร์ฟเวอร์ Apps Script ทันที
        this.showLoader('กำลังส่งข้อมูลการสำรวจ...', `ระบบกำลังอัปโหลดข้อมูลและภาพรวม ${this.photosList.length} รูปไปยัง Google Ecosystem`);
        
        try {
            const success = await this.uploadPayload(payload);
            if (success) {
                alert(`ส่งข้อมูลการสำรวจหน้างานสาขา ${payload.branch_code} พร้อมรูปถ่ายทั้งหมด ${this.photosList.length} รูปสำเร็จแล้ว!`);
                this.resetForm();
            } else {
                alert('ยิง API ไปยัง Apps Script ล้มเหลว! ระบบจะสำรองข้อมูลนี้เข้าหน่วยความจำชั่วคราวในเครื่องแทน');
                this.saveToOfflineQueue(payload);
            }
        } catch (e) {
            console.error("Upload error", e);
            alert('เกิดข้อผิดพลาดในการอัปโหลด! ข้อมูลจะถูกจัดเก็บในเครื่องเพื่อส่งใหม่อีกครั้ง');
            this.saveToOfflineQueue(payload);
        } finally {
            this.hideLoader();
        }
    }

    // API Upload to Google Apps Script
    async uploadPayload(payload) {
        try {
            const response = await fetch(CONFIG.API_URL, {
                method: 'POST',
                mode: 'no-cors',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });
            return true;
        } catch (e) {
            console.error(e);
            return false;
        }
    }

    // 💾 Offline Queue Local Storage Engine
    saveToOfflineQueue(payload) {
        let queue = [];
        try {
            queue = JSON.parse(localStorage.getItem('offline_survey_queue') || '[]');
        } catch (e) {
            queue = [];
        }
        
        payload.timestamp = new Date().toLocaleString('th-TH');
        queue.push(payload);
        
        localStorage.setItem('offline_survey_queue', JSON.stringify(queue));
        this.loadOfflineQueueCount();
        this.resetForm();
        
        alert('ออฟไลน์! บันทึกข้อมูลการสำรวจลงเครื่องเรียบร้อยแล้ว รอให้เน็ตต่อสำเร็จแล้วกดซิงค์ข้อมูล');
    }

    loadOfflineQueueCount() {
        let queue = [];
        try {
            queue = JSON.parse(localStorage.getItem('offline_survey_queue') || '[]');
        } catch (e) {
            queue = [];
        }
        
        if (queue.length > 0) {
            this.queueCountText.innerText = queue.length;
            this.queueBadge.style.display = 'inline-flex';
        } else {
            this.queueBadge.style.display = 'none';
        }
    }

    // Modal Control for Queue List
    showQueueModal() {
        let queue = [];
        try {
            queue = JSON.parse(localStorage.getItem('offline_survey_queue') || '[]');
        } catch (e) {
            queue = [];
        }
        
        this.queueList.innerHTML = '';
        
        if (queue.length === 0) {
            this.queueList.innerHTML = '<p style="text-align:center;color:var(--text-secondary);font-size:0.9rem;padding:20px 0;">ไม่มีรายการค้างส่งในเครื่อง</p>';
            document.getElementById('btn-sync-action').disabled = true;
        } else {
            document.getElementById('btn-sync-action').disabled = false;
            queue.forEach((item, index) => {
                const div = document.createElement('div');
                div.className = 'queue-item';
                div.innerHTML = `
                    <div class="queue-item-info">
                        <strong>สาขา ${item.branch_code}</strong>
                        <span style="color:var(--text-secondary);font-size:0.7rem;">ผู้ตรวจ: ${item.surveyor_name} (${item.photos ? item.photos.length : 0} ภาพ)</span>
                    </div>
                    <button type="button" style="background:transparent;border:none;color:var(--danger-color);font-weight:bold;cursor:pointer;" onclick="app.removeQueueItem(${index})">ลบ</button>
                `;
                this.queueList.appendChild(div);
            });
        }
        
        document.getElementById('queue-overlay').style.display = 'flex';
    }

    closeQueueModal() {
        document.getElementById('queue-overlay').style.display = 'none';
    }

    removeQueueItem(index) {
        let queue = JSON.parse(localStorage.getItem('offline_survey_queue') || '[]');
        queue.splice(index, 1);
        localStorage.setItem('offline_survey_queue', JSON.stringify(queue));
        this.loadOfflineQueueCount();
        this.showQueueModal();
    }

    // Sync all offline data at once
    async syncOfflineQueue() {
        if (!navigator.onLine) {
            alert('คุณยังอยู่ในสถานะออฟไลน์ ไม่สามารถส่งข้อมูลได้ในขณะนี้');
            return;
        }
        
        let queue = JSON.parse(localStorage.getItem('offline_survey_queue') || '[]');
        if (queue.length === 0) return;
        
        this.closeQueueModal();
        this.showLoader(`กำลังซิงค์ข้อมูลทั้งหมด (1/${queue.length})...`);
        
        let failedItems = [];
        for (let i = 0; i < queue.length; i++) {
            this.showLoader(`กำลังซิงค์ข้อมูล (${i + 1}/${queue.length})...`, `กำลังอัปโหลดสาขา ${queue[i].branch_code}`);
            
            const success = await this.uploadPayload(queue[i]);
            if (!success) {
                failedItems.push(queue[i]);
            }
        }
        
        localStorage.setItem('offline_survey_queue', JSON.stringify(failedItems));
        this.loadOfflineQueueCount();
        this.hideLoader();
        
        if (failedItems.length === 0) {
            alert('ซิงค์ข้อมูลการสำรวจออฟไลน์ทั้งหมดสำเร็จแล้ว!');
        } else {
            alert(`ซิงค์ข้อมูลล้มเหลวจำนวน ${failedItems.length} รายการ ถูกเก็บไว้รอส่งใหม่`);
        }
    }

    resetForm() {
        document.getElementById('branch-code').value = '';
        document.getElementById('branch-name').value = '';
        
        this.photosList = [];
        this.renderPhotosPreview();
        this.deleteMedia('video');
        
        this.stopCamera();
        this.btnCameraToggle.innerText = 'เปิดกล้องถ่ายสด';
        this.fileUploadInput.value = '';
        
        this.updateUIState();
    }
}

// Bind event listeners for input validation updates
document.getElementById('branch-code').addEventListener('input', () => app.updateUIState());
document.getElementById('branch-name').addEventListener('input', () => app.updateUIState());
document.getElementById('surveyor-name').addEventListener('input', () => app.updateUIState());

// Instantiate app globally
const app = new SurveyApp();
window.app = app;
