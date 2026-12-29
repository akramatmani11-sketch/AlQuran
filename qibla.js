const KAABA = { lat: 21.422487, lng: 39.826206 };

function toRad(d) {
  return (d * Math.PI) / 180;
}

function toDeg(r) {
  return (r * 180) / Math.PI;
}

function norm360(d) {
  return ((d % 360) + 360) % 360;
}

// حساب اتجاه الكعبة الحقيقي من موقع المستخدم (0 = شمال، 90 = شرق)
export function getQiblaBearing(lat, lng) {
  const phi1 = toRad(lat);
  const phi2 = toRad(KAABA.lat);
  const deltaLambda = toRad(KAABA.lng - lng);

  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);

  return norm360(toDeg(Math.atan2(y, x)));
}

// حساب المسافة التقريبية بالكيلومتر بين موقع المستخدم والكعبة المشرفة
export function getDistanceToKaabaKm(lat, lng) {
  const R = 6371;
  const dLat = toRad(KAABA.lat - lat);
  const dLng = toRad(KAABA.lng - lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat)) * Math.cos(toRad(KAABA.lat)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// حساب زاوية دوران إبرة/مؤشر الكعبة حسب اتجاه الهاتف
export function computeNeedleRotation(deviceHeadingDeg, qiblaBearingDeg) {
  return norm360(qiblaBearingDeg - deviceHeadingDeg);
}

// استماع لاتجاه البوصلة مع دعم فروق الأجهزة (أندرويد/iOS)
export function listenToCompass(onHeading) {
  const handler = (event) => {
    let heading = null;

    if (typeof event.webkitCompassHeading === "number") {
      heading = event.webkitCompassHeading;
    } else if (typeof event.alpha === "number") {
      heading = norm360(360 - event.alpha);
    }

    if (heading !== null) {
      onHeading(heading);
    }
  };

  window.addEventListener("deviceorientationabsolute", handler, true);
  window.addEventListener("deviceorientation", handler, true);

  return () => {
    window.removeEventListener("deviceorientationabsolute", handler, true);
    window.removeEventListener("deviceorientation", handler, true);
  };
}