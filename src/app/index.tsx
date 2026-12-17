import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, Dimensions, Alert } from 'react-native';
import { Accelerometer } from 'expo-sensors';
import {
  useAudioRecorder,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { EventSubscription } from 'expo-modules-core';

const { width } = Dimensions.get('window');
const MAX_POINTS = 80;

type SensorMode = 'vibration' | 'microphone';

export default function StethoscopeScreen() {
  const [mode, setMode] = useState<SensorMode>('vibration');
  const [dataPoints, setDataPoints] = useState<number[]>(new Array(MAX_POINTS).fill(0));
  const [sensitivity, setSensitivity] = useState<number>(600);
  const [bpm, setBpm] = useState<number>(0);
  const [isMonitoring, setIsMonitoring] = useState<boolean>(false);

  const gravity = useRef({ x: 0, y: 0, z: 0 });
  const isFirstReading = useRef<boolean>(true);
  const beatTimestamps = useRef<number[]>([]);
  const lastBeatTime = useRef<number>(0);

  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });

  const switchMode = (newMode: SensorMode) => {
    setIsMonitoring(false);
    setDataPoints(new Array(MAX_POINTS).fill(0));
    setBpm(0);
    beatTimestamps.current = [];
    isFirstReading.current = true;
    setMode(newMode);
  };

  const registerPeakIfBeat = (normalizedValue: number) => {
    const now = Date.now();
    if (normalizedValue > 65 && now - lastBeatTime.current > 330) {
      lastBeatTime.current = now;
      beatTimestamps.current.push(now);
      beatTimestamps.current = beatTimestamps.current.filter((t) => now - t < 10000);

      if (beatTimestamps.current.length >= 2) {
        const timestamps = beatTimestamps.current;
        const durationSec = (timestamps[timestamps.length - 1] - timestamps[0]) / 1000;
        const calculatedBpm = Math.round(((timestamps.length - 1) / durationSec) * 60);
        if (calculatedBpm >= 40 && calculatedBpm <= 200) {
          setBpm(calculatedBpm);
        }
      }
    }
  };

  // 1. Исправленный режим вибрации на прямом Accelerometer
  useEffect(() => {
    let subscription: EventSubscription | null = null;

    if (isMonitoring && mode === 'vibration') {
      isFirstReading.current = true;
      Accelerometer.setUpdateInterval(16);

      subscription = Accelerometer.addListener(({ x, y, z }) => {
        // При первом замере сразу запоминаем положение телефона, чтобы не было скачка
        if (isFirstReading.current) {
          gravity.current = { x, y, z };
          isFirstReading.current = false;
          return;
        }

        const alpha = 0.85;
        gravity.current.x = alpha * gravity.current.x + (1 - alpha) * x;
        gravity.current.y = alpha * gravity.current.y + (1 - alpha) * y;
        gravity.current.z = alpha * gravity.current.z + (1 - alpha) * z;

        const linearX = x - gravity.current.x;
        const linearY = y - gravity.current.y;
        const linearZ = z - gravity.current.z;

        const magnitude = Math.sqrt(
          linearX * linearX + linearY * linearY + linearZ * linearZ
        );

        // Усиленный множитель для улавливания слабых толчков сердца
        const scaledValue = magnitude * sensitivity * 6;

        registerPeakIfBeat(scaledValue);
        setDataPoints((prev) => [...prev.slice(1), scaledValue]);
      });
    }

    return () => {
      if (subscription) {
        subscription.remove();
      }
    };
  }, [isMonitoring, mode, sensitivity]);

  // 2. Режим микрофона (expo-audio)
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    let isActive = true;

    const startMic = async () => {
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Нет доступа', 'Разрешите доступ к микрофону в настройках iPhone.');
          setIsMonitoring(false);
          return;
        }

        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });

        await recorder.prepareToRecordAsync();
        recorder.record();

        interval = setInterval(() => {
          if (!isActive) return;
          const status = recorder.getStatus();
          if (status.isRecording && typeof status.metering === 'number') {
            const db = Math.max(status.metering, -60);
            const normalized = ((db + 60) / 60) * (sensitivity / 8);

            registerPeakIfBeat(normalized);
            setDataPoints((prev) => [...prev.slice(1), normalized]);
          }
        }, 40);
      } catch (err) {
        console.error('Ошибка микрофона:', err);
        setIsMonitoring(false);
      }
    };

    const stopMic = async () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
      try {
        if (recorder.isRecording) {
          await recorder.stop();
        }
      } catch (e) {}
    };

    if (isMonitoring && mode === 'microphone') {
      startMic();
    } else {
      stopMic();
    }

    return () => {
      isActive = false;
      stopMic();
    };
  }, [isMonitoring, mode, sensitivity]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>АКУСТИКА ТЕЛА</Text>
      <Text style={styles.subtitle}>
        {mode === 'vibration'
          ? 'Положите iPhone экраном вверх на грудную клетку'
          : 'Приложите нижний микрофон iPhone к телу в тишине'}
      </Text>

      <View style={styles.modeSelector}>
        <TouchableOpacity
          style={[styles.modeBtn, mode === 'vibration' && styles.modeBtnActive]}
          onPress={() => switchMode('vibration')}
        >
          <Text style={[styles.modeText, mode === 'vibration' && styles.modeTextActive]}>
            Вибрация (Сердце)
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.modeBtn, mode === 'microphone' && styles.modeBtnActive]}
          onPress={() => switchMode('microphone')}
        >
          <Text style={[styles.modeText, mode === 'microphone' && styles.modeTextActive]}>
            Микрофон (Органы)
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>ПУЛЬС (ОЦЕНКА)</Text>
          <Text style={[styles.statValue, { color: '#ff4d4d' }]}>
            {bpm > 0 ? `${bpm} уд/мин` : '--'}
          </Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>УСИЛЕНИЕ</Text>
          <Text style={styles.statValue}>x{sensitivity}</Text>
        </View>
      </View>

      <View style={styles.graphContainer}>
        <View style={styles.centerLine} />
        <View style={styles.barsWrapper}>
          {dataPoints.map((val, index) => {
            const barHeight = Math.min(Math.max(val, 2), 180);
            const isBeat = barHeight > 65;

            return (
              <View
                key={index}
                style={[
                  styles.bar,
                  {
                    height: barHeight,
                    backgroundColor: isBeat ? '#ff3b30' : '#00ff88',
                  },
                ]}
              />
            );
          })}
        </View>
      </View>

      <View style={styles.controlsRow}>
        <TouchableOpacity
          style={styles.btnSmall}
          onPress={() => setSensitivity((s) => Math.max(100, s - 100))}
        >
          <Text style={styles.btnText}>- Тише</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.btnSmall}
          onPress={() => setSensitivity((s) => Math.min(2000, s + 100))}
        >
          <Text style={styles.btnText}>+ Чувствительнее</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.btnMain, { backgroundColor: isMonitoring ? '#ff9500' : '#34c759' }]}
        onPress={() => {
          if (!isMonitoring) {
            beatTimestamps.current = [];
            setBpm(0);
          }
          setIsMonitoring(!isMonitoring);
        }}
      >
        <Text style={styles.btnText}>{isMonitoring ? 'Остановить замер' : 'Начать прослушивание'}</Text>
      </TouchableOpacity>

      <Text style={styles.disclaimer}>
        Ознакомительный инструмент. Не является медицинским прибором.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0d0d0f',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  title: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: 'bold',
    letterSpacing: 1.5,
  },
  subtitle: {
    color: '#8e8e93',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 16,
  },
  modeSelector: {
    flexDirection: 'row',
    backgroundColor: '#1c1c1e',
    borderRadius: 10,
    padding: 4,
    width: '100%',
    marginBottom: 16,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  modeBtnActive: {
    backgroundColor: '#3a3a3c',
  },
  modeText: {
    color: '#8e8e93',
    fontSize: 13,
    fontWeight: '600',
  },
  modeTextActive: {
    color: '#ffffff',
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 16,
  },
  statBox: {
    backgroundColor: '#1c1c1e',
    padding: 14,
    borderRadius: 12,
    width: '48%',
    alignItems: 'center',
  },
  statLabel: {
    color: '#8e8e93',
    fontSize: 11,
    marginBottom: 4,
  },
  statValue: {
    color: '#00ff88',
    fontSize: 20,
    fontWeight: 'bold',
  },
  graphContainer: {
    width: width - 40,
    height: 190,
    backgroundColor: '#161618',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2c2c2e',
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: 6,
    marginBottom: 18,
  },
  centerLine: {
    position: 'absolute',
    width: '100%',
    height: 1,
    backgroundColor: '#2c2c2e',
  },
  barsWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: '100%',
  },
  bar: {
    width: 2.5,
    borderRadius: 1.5,
  },
  controlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 12,
  },
  btnSmall: {
    backgroundColor: '#2c2c2e',
    paddingVertical: 12,
    borderRadius: 10,
    width: '48%',
    alignItems: 'center',
  },
  btnMain: {
    paddingVertical: 15,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
  },
  btnText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 15,
  },
  disclaimer: {
    color: '#636366',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 16,
  },
});
