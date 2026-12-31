import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polygon, Polyline, PROVIDER_GOOGLE, type BoundingBox } from 'react-native-maps';
import { light as c } from '../lib/theme';
import { LIGHT_MAP_STYLE } from '../lib/mapStyles';
import { toCoordinate, type Point } from '../lib/areas';

export type AreaMapProps = {
  stops: (Point & { id: string; label: string })[];
  areas: Point[][];
  /** While true a finger draws an area instead of moving the map. */
  drawing: boolean;
  onArea: (area: Point[]) => void;
};

// A new point only after the finger moved this far (screen points), and no more corners than the server takes.
const STEP = 8;
const MAX_POINTS = 200;

export default function AreaMap({ stops, areas, drawing, onArea }: AreaMapProps) {
  const map = useRef<MapView>(null);
  const size = useRef({ width: 0, height: 0 });
  const bounds = useRef<BoundingBox | null>(null);
  const finger = useRef<{ x: number; y: number }[]>([]);
  const [line, setLine] = useState<Point[]>([]);

  const readBounds = () => { void map.current?.getMapBoundaries().then((b) => { bounds.current = b; }).catch(() => {}); };
  const fit = () => { if (stops.length) map.current?.fitToCoordinates(stops, { edgePadding: { top: 60, right: 40, bottom: 60, left: 40 }, animated: false }); };

  const add = (x: number, y: number) => {
    const last = finger.current[finger.current.length - 1];
    if (!bounds.current || finger.current.length >= MAX_POINTS || (last && Math.hypot(x - last.x, y - last.y) < STEP)) return;
    finger.current.push({ x, y });
    const point = toCoordinate(x, y, size.current, bounds.current);
    setLine((points) => [...points, point]);
  };
  const finish = () => {
    const box = bounds.current;
    // A tap or a tiny scribble is not an area.
    if (box && finger.current.length >= 3) onArea(finger.current.map((p) => toCoordinate(p.x, p.y, size.current, box)));
    finger.current = [];
    setLine([]);
  };

  return (
    <View style={{ flex: 1 }} onLayout={(e) => { size.current = e.nativeEvent.layout; readBounds(); }}>
      <MapView
        ref={map}
        provider={PROVIDER_GOOGLE}
        customMapStyle={LIGHT_MAP_STYLE}
        style={{ flex: 1 }}
        initialRegion={{ latitude: stops[0]?.latitude ?? 0, longitude: stops[0]?.longitude ?? 0, latitudeDelta: 0.1, longitudeDelta: 0.1 }}
        onMapReady={() => { fit(); readBounds(); }}
        onRegionChangeComplete={readBounds}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
      >
        {stops.map((stop) => (
          <Marker key={stop.id} coordinate={stop} anchor={{ x: 0.5, y: 0.5 }}>
            <View style={s.pin}><Text style={s.pinText}>{stop.label}</Text></View>
          </Marker>
        ))}
        {areas.map((area, i) => <Polygon key={i} coordinates={area} strokeColor={c.link} strokeWidth={3} fillColor="rgba(37,99,235,0.15)" />)}
        {areas.map((area, i) => (
          <Marker key={`n${i}`} coordinate={area[0]} anchor={{ x: 0.5, y: 0.5 }} zIndex={20}>
            <View style={s.order}><Text style={s.orderText}>{i + 1}</Text></View>
          </Marker>
        ))}
        {line.length > 1 ? <Polyline coordinates={line} strokeColor={c.link} strokeWidth={3} /> : null}
      </MapView>
      {drawing ? (
        <View
          style={StyleSheet.absoluteFill}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => { finger.current = []; setLine([]); add(e.nativeEvent.locationX, e.nativeEvent.locationY); }}
          onResponderMove={(e) => add(e.nativeEvent.locationX, e.nativeEvent.locationY)}
          onResponderRelease={finish}
          onResponderTerminate={finish}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  pin: { minWidth: 28, height: 28, paddingHorizontal: 4, borderRadius: 14, backgroundColor: c.link, borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  pinText: { color: '#fff', fontWeight: '800', fontSize: 11 },
  order: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#18181B', borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  orderText: { color: '#fff', fontWeight: '800', fontSize: 15 },
});
