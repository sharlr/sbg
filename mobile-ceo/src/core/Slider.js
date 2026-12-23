import React, { useRef, useState } from 'react';
import { View, PanResponder } from 'react-native';
import { C } from './theme';

/** Minimal pure-JS slider (no native module). value/onValueChange in [min,max]. */
export default function Slider({ value = 0, minimumValue = 0, maximumValue = 1, onValueChange, style }) {
  const [w, setW] = useState(1);
  const wRef = useRef(1);
  const span = Math.max(1e-6, maximumValue - minimumValue);
  const pct = Math.min(1, Math.max(0, (value - minimumValue) / span));

  const fromX = (x) => minimumValue + Math.min(1, Math.max(0, x / wRef.current)) * span;
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => onValueChange?.(fromX(e.nativeEvent.locationX)),
    onPanResponderMove: (e) => onValueChange?.(fromX(e.nativeEvent.locationX)),
  })).current;

  return (
    <View style={[{ height: 34, justifyContent: 'center' }, style]}
      onLayout={(e) => { wRef.current = e.nativeEvent.layout.width; setW(e.nativeEvent.layout.width); }} {...pan.panHandlers}>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: C.border }}>
        <View style={{ height: 4, borderRadius: 2, width: pct * w, backgroundColor: C.primary }} />
      </View>
      <View style={{ position: 'absolute', left: Math.max(0, pct * w - 9), width: 18, height: 18, borderRadius: 9, backgroundColor: C.primary, borderWidth: 2, borderColor: '#fff' }} />
    </View>
  );
}
