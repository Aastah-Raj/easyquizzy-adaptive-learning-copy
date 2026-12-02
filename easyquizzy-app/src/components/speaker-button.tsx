import { Volume2, VolumeX } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';

import { speak, stop } from '../lib/tts';

type SpeakerButtonProps = {
  text: string;
  size?: number;
  color?: string;
  style?: object;
};

/** A small speaker icon that reads `text` aloud on tap, and stops on a second tap or when it unmounts. */
export function SpeakerButton({ text, size = 18, color = '#6366f1', style }: SpeakerButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, []);

  async function onPress() {
    if (speaking) {
      stop();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      await speak(text);
    } finally {
      if (mounted.current) setSpeaking(false);
    }
  }

  return (
    <TouchableOpacity
      style={[styles.btn, style]}
      onPress={onPress}
      accessibilityLabel={speaking ? 'Stop reading aloud' : 'Read aloud'}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      {speaking ? <VolumeX size={size} color={color} /> : <Volume2 size={size} color={color} />}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: { padding: 4 },
});
