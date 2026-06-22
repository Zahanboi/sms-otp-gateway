import React, { useState, useEffect, useRef } from 'react';
import { 
  SafeAreaView, 
  Text, 
  View, 
  StyleSheet, 
  Switch, 
  PermissionsAndroid, 
  Platform,
  Alert
} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import SendDirectSms from 'react-native-send-direct-sms'; // Third-party native module for sending SMS without UI

// Replace with your local network IP if testing on a physical device, e.g. 192.168.1.X
const SERVER_URL = 'http://YOUR_SERVER_IP:3000/api/device';
const DEVICE_TOKEN = 'your-device-bearer-token';

const App = () => {
  const [isActive, setIsActive] = useState(false);
  const [status, setStatus] = useState('Idle');
  const [isConnected, setIsConnected] = useState(true);
  const pollingInterval = useRef(null);

  // ==========================================
  // Error Handling: Connection Loss Monitor
  // ==========================================
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener(state => {
      setIsConnected(state.isConnected);
      if (!state.isConnected) {
        setStatus('Network disconnected. Waiting...');
        if (isActive) {
           stopPolling();
        }
      } else if (isActive && !pollingInterval.current) {
        startPolling();
      }
    });

    return () => {
      unsubscribe();
      if (pollingInterval.current) clearInterval(pollingInterval.current);
    };
  }, [isActive]);

  const requestSmsPermission = async () => {
    if (Platform.OS === 'android') {
      try {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.SEND_SMS,
          {
            title: 'Send SMS Permission',
            message: 'This app needs permission to send SMS for OTP delivery automatically in the background.',
            buttonNeutral: 'Ask Me Later',
            buttonNegative: 'Cancel',
            buttonPositive: 'OK',
          }
        );
        return granted === PermissionsAndroid.RESULTS.GRANTED;
      } catch (err) {
        console.warn(err);
        return false;
      }
    }
    return false;
  };

  const toggleActive = async () => {
    if (!isActive) {
      const hasPermission = await requestSmsPermission();
      if (!hasPermission) {
        Alert.alert('Permission Denied', 'Cannot start gateway without SEND_SMS permission.');
        return;
      }
      setIsActive(true);
      if (isConnected) startPolling();
    } else {
      setIsActive(false);
      stopPolling();
    }
  };

  // ==========================================
  // Secure Polling Mechanism
  // ==========================================
  const startPolling = () => {
    setStatus('Polling for jobs...');
    // We poll every 2 seconds. The server's cool-down throttling (5s) will handle rate.
    pollingInterval.current = setInterval(fetchNextJob, 2000);
  };

  const stopPolling = () => {
    if (pollingInterval.current) {
      clearInterval(pollingInterval.current);
      pollingInterval.current = null;
    }
    setStatus(isConnected ? 'Gateway paused' : 'Network Disconnected');
  };

  const fetchNextJob = async () => {
    try {
      const response = await fetch(`${SERVER_URL}/next-job`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${DEVICE_TOKEN}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) throw new Error(`Server status ${response.status}`);

      const data = await response.json();
      
      if (data.hasJob && data.job) {
        setStatus(`Processing job ${data.job.id}`);
        await processJob(data.job);
      } else {
        setStatus(data.reason === 'throttled' ? 'Server SMS Throttling active...' : 'Polling for jobs... (Queue Empty)');
      }
    } catch (error) {
      console.error('Fetch error:', error);
      setStatus(`Error fetching job: ${error.message}`);
    }
  };

  // ==========================================
  // Processing & SMS Native Delivery
  // ==========================================
  const processJob = async (job) => {
    const { id, phoneNumber, message } = job;
    try {
      // Secondary client-side validation
      if (!phoneNumber || phoneNumber.length < 5) {
        throw new Error('Invalid phone number received');
      }

      await sendSmsNative(phoneNumber, message);
      await reportJobStatus(id, 'success');
      setStatus(`Successfully sent SMS to ${phoneNumber}`);
    } catch (error) {
      console.error('Job error:', error);
      // Fallback reporting for failure
      await reportJobStatus(id, 'failed', error.message);
      setStatus(`Failed sending to ${phoneNumber}: ${error.message}`);
    }
  };

  const sendSmsNative = (phoneNumber, message) => {
    return new Promise((resolve, reject) => {
      SendDirectSms.sendDirectSms(phoneNumber, message)
        .then(res => resolve(res))
        .catch(err => reject(new Error(err || 'Native module failed to send')));
    });
  };

  const reportJobStatus = async (jobId, jobStatus, errorMsg = '') => {
    try {
      await fetch(`${SERVER_URL}/job-status`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${DEVICE_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ jobId, status: jobStatus, error: errorMsg })
      });
    } catch (error) {
      console.error('Status reporting failed:', error);
      // Optional: Add to an offline sync queue here
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>Secure SMS OTP Gateway</Text>
      
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.label}>Service Engine</Text>
          <Switch
            trackColor={{ false: '#767577', true: '#4caf50' }}
            thumbColor={isActive ? '#ffffff' : '#f4f3f4'}
            onValueChange={toggleActive}
            value={isActive}
            disabled={!isConnected}
          />
        </View>
        <Text style={[styles.statusText, !isConnected && styles.errorText]}>
          Status: {status}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Diagnostics</Text>
        <Text style={styles.infoText}>Server: {SERVER_URL}</Text>
        <Text style={[styles.infoText, { color: isConnected ? '#4caf50' : '#f44336' }]}>
          Network: {isConnected ? 'Connected' : 'Disconnected'}
        </Text>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f2f5', padding: 20 },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 20, textAlign: 'center', color: '#1a1a1a' },
  card: {
    backgroundColor: '#fff',
    padding: 20,
    borderRadius: 12,
    marginBottom: 15,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 },
  label: { fontSize: 18, fontWeight: '600', color: '#333' },
  statusText: { fontSize: 15, color: '#555', fontStyle: 'italic' },
  errorText: { color: '#d32f2f', fontWeight: 'bold' },
  infoText: { fontSize: 14, color: '#666', marginTop: 8 }
});

export default App;
