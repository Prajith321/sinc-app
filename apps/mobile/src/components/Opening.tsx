import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import { useVideoPlayer, VideoView } from 'expo-video';
import { fonts, useTheme } from '@/theme';

/** What covers the app at start: nothing decided yet (the system splash is up), the film, the logo, or nothing any more. */
export type OpeningKind = 'reading' | 'film' | 'logo' | 'gone';

const SEEN_KEY = 'sinc.welcomeFilmSeen';
const FADE_MS = 350;

const filmSeen = async () => {
  if (Platform.OS === 'web') return typeof localStorage === 'undefined' || localStorage.getItem(SEEN_KEY) === '1';
  return (await SecureStore.getItemAsync(SEEN_KEY)) === '1';
};
const markFilmSeen = async () => {
  if (Platform.OS === 'web') return void localStorage.setItem(SEEN_KEY, '1');
  await SecureStore.setItemAsync(SEEN_KEY, '1');
};
const hideSplash = () => void SplashScreen.hideAsync().catch(() => {});

type Props = {
  kind: OpeningKind;
  onKind: (kind: OpeningKind) => void;
  /** The app behind is ready to be seen. Until then the last picture stays. */
  ready: boolean;
};

/**
 * The welcome film once after installing, the short logo animation at every later start. Coming back to an app that
 * is still running shows neither. The app loads behind it, so the film and the animation do not delay it.
 */
export function Opening({ kind, onKind, ready }: Props) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const [played, setPlayed] = useState(false);
  const opacity = useSharedValue(1);
  const finish = useCallback(() => setPlayed(true), []);
  const showLogo = useCallback(() => onKind('logo'), [onKind]);

  useEffect(() => {
    if (kind !== 'reading') return;
    let live = true;
    filmSeen()
      .catch(() => true)
      .then((seen) => live && onKind(seen || reduce ? 'logo' : 'film'));
    return () => {
      live = false;
    };
  }, [kind, onKind, reduce]);

  useEffect(() => {
    if (!played || !ready) return;
    opacity.set(withTiming(0, { duration: FADE_MS }));
    const timer = setTimeout(() => onKind('gone'), FADE_MS);
    return () => clearTimeout(timer);
  }, [played, ready, opacity, onKind]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  if (kind === 'reading' || kind === 'gone') return null;
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: kind === 'film' ? '#FFFFFF' : t.c.bgApp }, style]}
      pointerEvents={played && ready ? 'none' : 'auto'}
      accessibilityViewIsModal
    >
      {kind === 'film' ? <Film onEnd={finish} onFail={showLogo} /> : <LogoAnimation still={reduce} onEnd={finish} />}
    </Animated.View>
  );
}

const FILM_START_LIMIT_MS = 4000;
const FILM_LIMIT_MS = 22000; // the film is 16.9 s long

function Film({ onEnd, onFail }: { onEnd: () => void; onFail: () => void }) {
  const insets = useSafeAreaInsets();
  const [started, setStarted] = useState(false);
  const player = useVideoPlayer(require('../../assets/opening/welcome-film.mp4'), (p) => {
    // The film has no sound; this keeps the member's music playing.
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
  });

  useEffect(() => {
    const end = player.addListener('playToEnd', onEnd);
    const status = player.addListener('statusChange', ({ status: s }) => {
      if (s === 'error') onFail();
    });
    player.play(); // not in the setup above: the web player ignores it until its view is there
    return () => {
      end.remove();
      status.remove();
    };
  }, [player, onEnd, onFail]);

  // A phone that cannot play the film must still get into the app.
  useEffect(() => {
    const timer = started ? setTimeout(onEnd, FILM_LIMIT_MS) : setTimeout(onFail, FILM_START_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [started, onEnd, onFail]);

  const onFirstFrame = () => {
    setStarted(true);
    hideSplash();
    markFilmSeen().catch(() => {});
  };

  return (
    <>
      <View style={StyleSheet.absoluteFill} accessible accessibilityRole="image" accessibilityLabel="SINC welcome film">
        {/* A texture view can fade out with its parent; Android's default surface cannot. */}
        <VideoView player={player} style={styles.film} contentFit="contain" nativeControls={false} surfaceType="textureView" onFirstFrameRender={onFirstFrame} />
      </View>
      {started && (
        <Pressable
          onPress={onEnd}
          accessibilityRole="button"
          accessibilityLabel="Skip the welcome film"
          style={({ pressed }) => [styles.skip, { bottom: insets.bottom + 20, right: insets.right + 20, opacity: pressed ? 0.7 : 1 }]}
        >
          <Text style={styles.skipText}>Skip</Text>
        </Pressable>
      )}
    </>
  );
}

// The logo animation of the first website, drawn with its numbers. Lengths are pixels of the 1254 px source logo.
const PIECES = [
  { src: require('../../assets/opening/logo-piece-1.webp'), arm: true, x: 192, y: 508, w: 506, h: 568, cx: 394.34, cy: 785.27 },
  { src: require('../../assets/opening/logo-piece-2.webp'), arm: true, x: 327, y: 340, w: 585, h: 505, cx: 692.24, cy: 511.46 },
  { src: require('../../assets/opening/logo-piece-3.webp'), arm: true, x: 469, y: 553, w: 571, h: 512, cx: 805.82, cy: 884.99 },
  { src: require('../../assets/opening/logo-piece-4.webp'), arm: false, x: 506, y: 168, w: 241, h: 228, cx: 626.52, cy: 281.44 },
  { src: require('../../assets/opening/logo-piece-5.webp'), arm: false, x: 916, y: 818, w: 233, h: 226, cx: 1032.32, cy: 930.37 },
  { src: require('../../assets/opening/logo-piece-6.webp'), arm: false, x: 104, y: 818, w: 231, h: 226, cx: 218.34, cy: 930.37 },
];
const SWIRL = { x: 625.73, y: 714.06 };
const LOGO = { cx: 626, cy: 622, w: 1050, h: 894 };
const LOGO_SECONDS = 1.6;
const LOGO_SPEED = 1.6;
const LETTERS = ['S', 'I', 'N', 'C'];
const LETTER_COLORS = {
  light: ['#0A26A8', '#0F3CC5', '#1352E2', '#1868FF'],
  dark: ['#3F7BF0', '#558BF5', '#6C9CFA', '#86AFFF'],
};

const prog = (time: number, start: number, length: number) => {
  'worklet';
  return Math.max(0, Math.min(1, (time - start) / length));
};
const outCubic = (p: number) => {
  'worklet';
  return 1 - Math.pow(1 - p, 3);
};
const outBack = (p: number, s: number) => {
  'worklet';
  return 1 + (s + 1) * Math.pow(p - 1, 3) + s * Math.pow(p - 1, 2);
};

function LogoAnimation({ still, onEnd }: { still: boolean; onEnd: () => void }) {
  const t = useTheme();
  const { width, height } = useWindowDimensions();
  const unit = Math.min(width / 960, height / 1080);
  const scale = 0.46 * unit;
  const time = useSharedValue(still ? LOGO_SECONDS : 0);
  const loaded = useRef(0);
  const [go, setGo] = useState(false);

  // Starts when the pieces are in memory, so none of them pops in late.
  const onPiece = () => {
    loaded.current += 1;
    if (loaded.current >= PIECES.length) setGo(true);
  };
  useEffect(() => {
    const timer = setTimeout(() => setGo(true), 1200);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!go) return;
    hideSplash();
    if (!still) time.set(withTiming(LOGO_SECONDS, { duration: LOGO_SECONDS * 1000, easing: Easing.linear }));
    const timer = setTimeout(onEnd, still ? 700 : LOGO_SECONDS * 1000 + 80);
    return () => clearTimeout(timer);
  }, [go, still, time, onEnd]);

  const fontSize = 150 * unit;
  return (
    <Pressable style={styles.stage} onPress={onEnd} accessibilityRole="image" accessibilityLabel="SINC">
      <View style={{ width: LOGO.w * scale, height: LOGO.h * scale }}>
        <Ring time={time} start={1.33} peak={0.42} unit={unit} scale={scale} />
        <Ring time={time} start={1.51} peak={0.26} unit={unit} scale={scale} />
        {PIECES.map((piece, i) => (
          <Piece key={i} piece={piece} index={i} time={time} scale={scale} onReady={onPiece} />
        ))}
      </View>
      <View style={[styles.word, { marginTop: 28 * unit, gap: 0.14 * fontSize }]}>
        {LETTERS.map((letter, i) => (
          <Letter key={letter} letter={letter} index={i} time={time} fontSize={fontSize} color={LETTER_COLORS[t.name][i]} />
        ))}
      </View>
    </Pressable>
  );
}

function Piece({ piece, index, time, scale, onReady }: { piece: (typeof PIECES)[number]; index: number; time: SharedValue<number>; scale: number; onReady: () => void }) {
  const { arm, x, y, w, h, cx, cy } = piece;
  // The middle of the picture, which React Native turns and scales around.
  const mx = x + w / 2;
  const my = y + h / 2;
  const style = useAnimatedStyle(() => {
    const now = time.get() * LOGO_SPEED;
    // Turned and scaled around (ox, oy), then moved by (dx, dy).
    let ox = cx, oy = cy, dx = 0, dy = 0, angle = 0, size = 1, opacity = 1;
    if (arm) {
      const p = prog(now, 0.05 + 0.08 * index, 1.05);
      ox = SWIRL.x;
      oy = SWIRL.y;
      angle = -150 * (1 - outCubic(p));
      size = 0.35 + 0.65 * outBack(Math.min(p * 1.1, 1), 1.1);
      opacity = Math.min(p / 0.3, 1);
    } else {
      const p = prog(now, 0.72 + 0.1 * (index - 3), 0.62);
      const length = Math.hypot(cx - SWIRL.x, cy - SWIRL.y);
      const away = 260 * (1 - outCubic(p));
      dx = ((cx - SWIRL.x) / length) * away;
      dy = ((cy - SWIRL.y) / length) * away;
      size = Math.max(outBack(p, 2.2), 0);
      opacity = Math.min(p / 0.2, 1);
    }
    const rad = (angle * Math.PI) / 180;
    const vx = (mx - ox) * size;
    const vy = (my - oy) * size;
    return {
      opacity,
      transform: [
        { translateX: (ox + vx * Math.cos(rad) - vy * Math.sin(rad) + dx - mx) * scale },
        { translateY: (oy + vx * Math.sin(rad) + vy * Math.cos(rad) + dy - my) * scale },
        { rotate: `${angle}deg` },
        { scale: size },
      ],
    };
  });
  const place = { left: (x - LOGO.cx + LOGO.w / 2) * scale, top: (y - LOGO.cy + LOGO.h / 2) * scale, width: w * scale, height: h * scale };
  return (
    <Animated.View style={[styles.piece, place, style]}>
      <Image source={piece.src} style={StyleSheet.absoluteFill} contentFit="fill" onLoad={onReady} onError={onReady} accessibilityIgnoresInvertColors />
    </Animated.View>
  );
}

function Ring({ time, start, peak, unit, scale }: { time: SharedValue<number>; start: number; peak: number; unit: number; scale: number }) {
  const radius = 580 * unit;
  const style = useAnimatedStyle(() => {
    const p = prog(time.get() * LOGO_SPEED, start, 1);
    return {
      opacity: p > 0 && p < 1 ? peak * Math.pow(1 - p, 1.5) : 0,
      transform: [{ scale: (150 + 430 * outCubic(p)) / 580 }],
    };
  });
  const place = {
    left: (SWIRL.x - LOGO.cx + LOGO.w / 2) * scale - radius,
    top: (SWIRL.y - LOGO.cy + LOGO.h / 2) * scale - radius,
    width: radius * 2,
    height: radius * 2,
    borderRadius: radius,
    borderWidth: Math.max(4 * unit, 1),
  };
  return <Animated.View style={[styles.ring, place, style]} />;
}

function Letter({ letter, index, time, fontSize, color }: { letter: string; index: number; time: SharedValue<number>; fontSize: number; color: string }) {
  const height = fontSize * 1.26;
  const style = useAnimatedStyle(() => {
    const p = prog(time.get(), 0.6 + 0.05 * index, 0.45);
    return { transform: [{ translateY: Math.pow(1 - p, 4) * height }] };
  });
  return (
    <View style={{ height, overflow: 'hidden' }}>
      <Animated.Text allowFontScaling={false} style={[{ fontFamily: fonts.extrabold, fontSize, lineHeight: height, color }, style]}>
        {letter}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  film: { width: '100%', height: '100%' },
  stage: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  piece: { position: 'absolute' },
  ring: { position: 'absolute', borderColor: '#286EFF' },
  word: { flexDirection: 'row' },
  skip: {
    position: 'absolute',
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#C9D7FF',
    backgroundColor: '#FFFFFF',
  },
  skipText: { fontFamily: fonts.semibold, fontSize: 14, color: '#1C40B8' },
});
