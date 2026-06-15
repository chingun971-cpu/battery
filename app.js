// --- SIMULATION PARAMETERS & STATE ---
const GRID_SIZE = 4;
const INITIAL_TEMP = 25.0; // °C
const AMBIENT_TEMP = 25.0; // °C
const RUNAWAY_THRESHOLD = 150.0; // °C (Thermal Runaway trigger)
const ACTIVATION_ENERGY_FACTOR = 4200; // Arrhenius heat constant

let cells = [];
let coolantType = 'air'; // 'air', 'pcm', 'hydrogel', 'nitrogen'
let coolantReservoir = 100.0; // %
let energyGenerated = 0; // MWh
let goalEnergy = 2000; // MWh
let isRunning = false;
let simInterval = null;
let timeElapsed = 0;

// Chart.js instance
let chart = null;
let chartTimeData = [];
let chartMaxTempData = [];
let chartAvgTempData = [];

// --- DOM ELEMENTS ---
const gridContainer = document.getElementById('battery-grid');
const loadSlider = document.getElementById('load-slider');
const loadValue = document.getElementById('load-value');
const btnStart = document.getElementById('btn-start');
const btnReset = document.getElementById('btn-reset');
const btnModalClose = document.getElementById('btn-modal-close');
const modalScreen = document.getElementById('modal-screen');
const modalTitle = document.getElementById('modal-title');
const modalMessage = document.getElementById('modal-message');
const energyProgressText = document.getElementById('energy-progress');
const statMaxTemp = document.getElementById('stat-max-temp');
const statAvgTemp = document.getElementById('stat-avg-temp');
const statCoolEfficiency = document.getElementById('stat-cool-efficiency');
const coolantReservoirFill = document.getElementById('coolant-reservoir');
const missionStateText = document.getElementById('mission-state');

// --- COOLANT PROPERTIES ---
const CoolantSpecs = {
    air: {
        efficiency: 1.0,
        depletionRate: 0.0,
        latentCapacity: 0,
        desc: "기본 공기 대류 냉각"
    },
    pcm: {
        efficiency: 2.2,
        depletionRate: 0.15, // Slowly depletes while active
        latentCapacity: 450, // Temporary heat absorption capacity around phase change temp (55-65°C)
        desc: "상변화 물질 (60°C 부근 정체)"
    },
    hydrogel: {
        efficiency: 6.5,
        depletionRate: 2.5, // Rapid evap depletion
        latentCapacity: 0,
        desc: "하이드로겔 기화 냉각 (고효율 소진)"
    },
    nitrogen: {
        efficiency: 12.0,
        depletionRate: 4.0, // Extremely rapid LN2 depletion
        latentCapacity: 0,
        desc: "액체 질소 급속 분사"
    }
};

// --- INITIALIZATION ---
function init() {
    createGrid();
    setupEventListeners();
    initChart();
    resetSimulation();
}

function createGrid() {
    gridContainer.innerHTML = '';
    cells = [];
    for (let r = 0; r < GRID_SIZE; r++) {
        cells[r] = [];
        for (let c = 0; c < GRID_SIZE; c++) {
            const cellId = `R${r+1}C${c+1}`;
            const cellEl = document.createElement('div');
            cellEl.className = 'cell temp-safe';
            cellEl.id = `cell-${r}-${c}`;
            
            const cellBg = document.createElement('div');
            cellBg.className = 'cell-bg';
            
            const cellTemp = document.createElement('span');
            cellTemp.className = 'cell-temp';
            cellTemp.innerText = `${INITIAL_TEMP.toFixed(1)}°C`;
            
            const cellLabel = document.createElement('span');
            cellLabel.className = 'cell-id';
            cellLabel.innerText = cellId;

            cellEl.appendChild(cellBg);
            cellEl.appendChild(cellTemp);
            cellEl.appendChild(cellLabel);
            gridContainer.appendChild(cellEl);

            cells[r][c] = {
                temp: INITIAL_TEMP,
                pcmLatentLeft: CoolantSpecs.pcm.latentCapacity, // PCM latent heat buffer per cell
                isRunaway: false,
                element: cellEl,
                tempElement: cellTemp
            };
        }
    }
}

function setupEventListeners() {
    // Current load slider
    loadSlider.addEventListener('input', (e) => {
        loadValue.innerText = `${e.target.value} A`;
    });

    // Coolant buttons
    const coolantButtons = document.querySelectorAll('.coolant-btn');
    coolantButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            if (coolantReservoir <= 0 && btn.dataset.coolant !== 'air') {
                return; // Can't choose depleted coolant
            }
            coolantButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            coolantType = btn.dataset.coolant;
            updateCoolantUI();
        });
    });

    btnStart.addEventListener('click', toggleSimulation);
    btnReset.addEventListener('click', resetSimulation);
    btnModalClose.addEventListener('click', () => {
        modalScreen.classList.add('hidden');
        resetSimulation();
    });
}

function updateCoolantUI() {
    const activeSpec = CoolantSpecs[coolantType];
    const efficiencyPct = Math.round(activeSpec.efficiency * 100);
    statCoolEfficiency.innerText = `${efficiencyPct}%`;

    // Disable button if coolant is empty
    document.querySelectorAll('.coolant-btn').forEach(btn => {
        const type = btn.dataset.coolant;
        if (type !== 'air' && coolantReservoir <= 0) {
            btn.classList.add('depleted');
            btn.style.opacity = '0.4';
            btn.style.pointerEvents = 'none';
        } else {
            btn.classList.remove('depleted');
            btn.style.opacity = '1';
            btn.style.pointerEvents = 'auto';
        }
    });
}

function initChart() {
    const ctx = document.getElementById('tempChart').getContext('2d');
    chart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: chartTimeData,
            datasets: [
                {
                    label: '최대 온도 (°C)',
                    data: chartMaxTempData,
                    borderColor: '#ff073a',
                    backgroundColor: 'rgba(255, 7, 58, 0.1)',
                    borderWidth: 2,
                    tension: 0.2,
                    fill: false
                },
                {
                    label: '평균 온도 (°C)',
                    data: chartAvgTempData,
                    borderColor: '#00f2fe',
                    borderWidth: 2,
                    tension: 0.2,
                    fill: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    title: { display: true, text: '시간 (초)', color: '#94a3b8' },
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8' }
                },
                y: {
                    title: { display: true, text: '온도 (°C)', color: '#94a3b8' },
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8' },
                    min: 20,
                    max: 180
                }
            },
            plugins: {
                legend: {
                    labels: { color: '#f8fafc' }
                }
            }
        }
    });
}

// --- SIMULATION ENGINE ---
function toggleSimulation() {
    if (isRunning) {
        pauseSimulation();
    } else {
        startSimulation();
    }
}

function startSimulation() {
    isRunning = true;
    btnStart.innerText = "시뮬레이션 일시정지";
    btnStart.classList.remove('primary-btn');
    btnStart.classList.add('secondary-btn');
    missionStateText.innerText = "가동 중";
    missionStateText.className = "state-running";

    // Trigger local runaway source in the center cell to start the scenario
    // (This simulates an internal defect in one of the central cells)
    if (timeElapsed === 0) {
        cells[1][1].temp = 45.0; 
        cells[2][2].temp = 48.0;
    }

    simInterval = setInterval(simulationStep, 100); // Fast ticks (10 steps = 1 sec)
}

function pauseSimulation() {
    isRunning = false;
    btnStart.innerText = "시뮬레이션 시작";
    btnStart.classList.remove('secondary-btn');
    btnStart.classList.add('primary-btn');
    missionStateText.innerText = "일시 정지";
    missionStateText.className = "state-idle";
    clearInterval(simInterval);
}

function resetSimulation() {
    pauseSimulation();
    timeElapsed = 0;
    energyGenerated = 0;
    coolantReservoir = 100.0;
    coolantType = 'air';

    // Reset buttons
    document.querySelectorAll('.coolant-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
    });
    document.getElementById('btn-air').classList.add('active');

    // Create fresh grid
    createGrid();
    
    // Update stats
    updateCoolantUI();
    updateTelemetryStats();
    energyProgressText.innerText = `0 / ${goalEnergy} MWh`;
    coolantReservoirFill.style.width = '100%';

    // Reset Chart
    chartTimeData.length = 0;
    chartMaxTempData.length = 0;
    chartAvgTempData.length = 0;
    chart.update();

    modalScreen.classList.add('hidden');
    modalScreen.querySelector('.modal-content').classList.remove('fail');
}

function simulationStep() {
    timeElapsed += 0.1;

    const currentLoad = parseFloat(loadSlider.value);
    
    // 1. Consume Coolant Reservoir
    const activeSpec = CoolantSpecs[coolantType];
    if (coolantType !== 'air') {
        coolantReservoir -= activeSpec.depletionRate * 0.1;
        if (coolantReservoir <= 0) {
            coolantReservoir = 0;
            coolantType = 'air'; // Default to air
            document.querySelectorAll('.coolant-btn').forEach(b => b.classList.remove('active'));
            document.getElementById('btn-air').classList.add('active');
        }
        coolantReservoirFill.style.width = `${coolantReservoir}%`;
        updateCoolantUI();
    }

    // 2. Heat Generation & Cooling model per cell
    let nextTemps = [];
    for (let r = 0; r < GRID_SIZE; r++) {
        nextTemps[r] = [];
        for (let c = 0; c < GRID_SIZE; c++) {
            const cell = cells[r][c];
            
            // Base Joule heating: Q_joule = I^2 * R * dt
            // (Higher load -> dramatic rise in heat)
            const jouleHeat = 0.00015 * Math.pow(currentLoad, 2);

            // Arrhenius Chemical reaction self-heating:
            // k = C * exp(-Ea / (T + 273))
            // Only becomes significant above 80°C
            let reactionHeat = 0;
            if (cell.temp > 75.0) {
                const Kelvin = cell.temp + 273.15;
                reactionHeat = 12000000 * Math.exp(-ACTIVATION_ENERGY_FACTOR / Kelvin);
            }

            // Heat dissipation depending on chosen coolant
            let coolRate = 0.04 * (cell.temp - AMBIENT_TEMP) * activeSpec.efficiency;

            // Chemical specifics adjustments:
            if (coolantType === 'pcm' && cell.temp >= 58.0 && cell.temp <= 66.0 && cell.pcmLatentLeft > 0) {
                // PCM melts and absorbs latent heat: highly suppressed temperature change
                coolRate += reactionHeat + jouleHeat; // Match heat input to create flat plateau
                cell.pcmLatentLeft -= 1.5; 
            } else if (coolantType === 'hydrogel') {
                // Hydrogel water evap provides strong cooling
                coolRate += 0.95;
            } else if (coolantType === 'nitrogen') {
                // Ultra cryogenic cooling
                coolRate += 2.2;
            }

            let tempChange = jouleHeat + reactionHeat - coolRate;

            // Store next temperature
            nextTemps[r][c] = Math.max(AMBIENT_TEMP, cell.temp + tempChange * 0.1);
        }
    }

    // 3. Thermal Conduction between adjacent cells
    // Q_cond = K * (T_neighbor - T_self)
    const thermalConductionCoeff = 0.08; // Heat transfer rate
    let finalTemps = [];
    for (let r = 0; r < GRID_SIZE; r++) {
        finalTemps[r] = [];
        for (let c = 0; c < GRID_SIZE; c++) {
            let selfTemp = nextTemps[r][c];
            let transferAmount = 0;

            // Up, Down, Left, Right
            const neighbors = [
                [r-1, c], [r+1, c], [r, c-1], [r, c+1]
            ];

            neighbors.forEach(([nr, nc]) => {
                if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
                    transferAmount += thermalConductionCoeff * (nextTemps[nr][nc] - selfTemp);
                }
            });

            finalTemps[r][c] = selfTemp + transferAmount * 0.1;
        }
    }

    // 4. Update state and UI
    let maxTemp = 0;
    let sumTemp = 0;
    let runawayOccurred = false;

    for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
            const cell = cells[r][c];
            cell.temp = finalTemps[r][c];
            
            // Check for runaway
            if (cell.temp >= RUNAWAY_THRESHOLD) {
                cell.isRunaway = true;
                runawayOccurred = true;
            }

            maxTemp = Math.max(maxTemp, cell.temp);
            sumTemp += cell.temp;

            // UI style updates
            cell.tempElement.innerText = `${cell.temp.toFixed(1)}°C`;
            
            // Clear status classes
            cell.element.className = 'cell';
            if (cell.temp < 60) {
                cell.element.classList.add('temp-safe');
            } else if (cell.temp < 100) {
                cell.element.classList.add('temp-warning');
            } else if (cell.temp < RUNAWAY_THRESHOLD) {
                cell.element.classList.add('temp-danger');
            } else {
                cell.element.classList.add('temp-runaway');
            }
        }
    }

    const avgTemp = sumTemp / (GRID_SIZE * GRID_SIZE);

    // 5. Generate Energy (based on load current)
    // Energy generated per tick: I * V_const
    const power = (currentLoad * 0.05); // MW equivalent
    energyGenerated += power;
    energyProgressText.innerText = `${Math.min(goalEnergy, Math.round(energyGenerated))} / ${goalEnergy} MWh`;

    updateTelemetryStats(maxTemp, avgTemp);

    // 6. Update Live Chart (every 1 second of simulation time)
    if (Math.round(timeElapsed * 10) % 10 === 0) {
        chartTimeData.push(Math.round(timeElapsed));
        chartMaxTempData.push(parseFloat(maxTemp.toFixed(1)));
        chartAvgTempData.push(parseFloat(avgTemp.toFixed(1)));

        // Shift chart to keep view neat
        if (chartTimeData.length > 30) {
            chartTimeData.shift();
            chartMaxTempData.shift();
            chartAvgTempData.shift();
        }
        chart.update();
    }

    // 7. Check Mission Win/Loss Criteria
    if (runawayOccurred) {
        triggerMissionEnd(false, "경고: 배터리 셀이 150°C 임계점을 초과하여 열 폭주 체인 반응이 유발되었습니다! 셀 내부 분리막이 완전히 파손되었습니다.");
    } else if (energyGenerated >= goalEnergy) {
        triggerMissionEnd(true, `축하합니다! 배터리를 열 위험으로부터 제어하면서 목표 발전량 ${goalEnergy} MWh를 달성했습니다. 우수한 에너지 효율로 임무를 완료했습니다.`);
    }
}

function updateTelemetryStats(maxVal = INITIAL_TEMP, avgVal = INITIAL_TEMP) {
    statMaxTemp.innerText = `${maxVal.toFixed(1)} °C`;
    statAvgTemp.innerText = `${avgVal.toFixed(1)} °C`;
    
    if (maxVal > 110) {
        statMaxTemp.style.color = '#ff073a';
    } else if (maxVal > 70) {
        statMaxTemp.style.color = '#ff6a00';
    } else {
        statMaxTemp.style.color = '#4facfe';
    }
}

function triggerMissionEnd(isWin, message) {
    pauseSimulation();
    modalScreen.classList.remove('hidden');
    const content = modalScreen.querySelector('.modal-content');
    
    if (isWin) {
        content.classList.remove('fail');
        modalTitle.innerText = "MISSION COMPLETED";
        modalTitle.style.color = '#39ff14';
        modalMessage.innerText = message;
    } else {
        content.classList.add('fail');
        modalTitle.innerText = "MISSION FAILED";
        modalTitle.style.color = '#ff073a';
        modalMessage.innerText = message;
    }
}

// --- START ---
window.onload = init;
