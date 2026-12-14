const snowEyeLanguage = (() => {
  const key = 'snow-eye-language';
  let language = /^ko\b/i.test(navigator.language) ? 'ko' : 'en';
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'en' || saved === 'ko') language = saved;
  } catch {}
  const phrases = new Map([
    ["SNOW EYE 공장 (눈/비)","SNOW EYE factory (snow/rain)"],
    ["12/11 후속 공지 · 적설 부족으로 스키 영업 재개 연기 · 재개일 미정 · 관광 곤돌라·알펜쿼드 정상", "Dec 11 update · Ski reopening postponed due to insufficient snow · Reopening date unconfirmed · Sightseeing gondola and Alpen Quad operating normally"],
    ["12/12~13 스키 영업 휴업 · 핫포 셔틀버스 전편 운휴 · 재개·운행 일정 추후 공지", "Ski operations suspended Dec 12–13 · All Happo Shuttle Bus services cancelled · Reopening and bus schedules to be announced"],
    ["12/11 후속 공지 · 약 20cm 적설에도 슬로프 개방 불가로 휴업 지속 · 셔틀·온천도 재개까지 미운영", "Dec 11 update · Closure continues despite about 20 cm of snow as slopes cannot open · Shuttle buses and onsen remain closed until ski operations resume"],
    ["12/11 이후 한노키 상부만 활주 · 하부 폐쇄 유지 · 12/12부터 초반 시즌 요금 연장(종료일 미정)", "From Dec 11 only upper Hannoki open for skiing · Lower slopes remain closed · Early-season lift rates extended from Dec 12 until further notice"],
    ["12/11 옐로우·핑크·뉴레드·레드 주간·야간 OPEN · 주간 08:30~16:30 · 야간 18:00~22:00 · 기상에 따라 변경", "Dec 11 Yellow, Pink, New Red and Red OPEN for day and night skiing · Daytime 08:30–16:30 · Night 18:00–22:00 · Subject to weather"],
    ["12/6부터 적설 부족·고온·강우로 스키 영업 일시 휴업 · 강설·적설 상황에 따라 재개일 추후 공지", "Ski operations temporarily suspended from Dec 6 due to limited snow, warmth and rain · Reopening to be announced after snowfall and snow conditions improve"],
    ["12/12부터 나가사카 관광 곤돌라만 운영 · 활주 불가 · 09:00~15:30(하행 16:00) · 스키 재개일 미정", "Nagasaka sightseeing gondola only from Dec 12 · No skiing · 09:00–15:30 (last descent 16:00) · Ski reopening date unconfirmed"],
    ["12/10 운영 현황 · 옐로우·핑크·뉴레드·레드 주간 OPEN · 08:30~16:30 · 기상에 따라 변경", "Dec 10 operations · Yellow, Pink, New Red and Red OPEN for daytime skiing · 08:30–16:30 · Subject to weather"],
    ["시간대별 강설량 그래프","Hourly snowfall chart"],
    ["시간대별 강설량","Hourly snowfall"], ["가장 많이","Peak"],
    ["눈 예보 없음","No snow forecast"], ["막대를 누르면 아래 표로 이동","Tap a bar to jump to that hour"],
    ["눈 cm","Snow cm"], ["비 mm","Rain mm"], ["지금","Now"], ["합계 ","Total "],
    ["SNOW EYE 자체 예보 · ","SNOW EYE forecast · "],
    ["현지 시간 기준 · ECMWF 원본으로 만든 SNOW EYE 예보 · 기온·바람은 그 높이의 공기 자료 · 시야는 습도·눈으로 추정 · 공식 실측 적설 깊이와 다름","Local time · SNOW EYE forecast from ECMWF source data · Temperature and wind use air data at that elevation · Visibility estimated from humidity and snow · Not measured snow depth"],
    ["시야(추정)","Visibility (estimated)"],
    ["돌풍","Gusts"], ["시야 ","Visibility "], ["좋음","Good"], ["나쁨","Poor"],
    ["SNOW EYE 자체 예보(ECMWF 9km 원본 · 하루 2번 갱신)","SNOW EYE forecast (ECMWF 9km source · updated twice daily)"],
    ["적설은 SNOW EYE 계산","snowfall calculated by SNOW EYE"],
    ["실측 학습 보정","Observation-trained correction"],
    ["스키장 공식 발표와 맞춰 보며 배운 보정","Correction learned from official resort reports"],
    ["눈 ×","Snow ×"],
    ["SNOW EYE 자체 예보(ECMWF 9km 원본 · 하루 2번 갱신) · 적설은 SNOW EYE 계산","SNOW EYE forecast (ECMWF 9km source · updated twice daily) · snowfall calculated by SNOW EYE"],
    ["12/8~11 강우로 스키 영업 휴업 · 관광 곤돌라·알펜쿼드 정상 · 12/12 이후 일정은 12/11 10시 공지","Ski operations suspended Dec 8–11 due to rain · Sightseeing gondola and Alpen Quad operating normally · Update for Dec 12 onward due Dec 11 at 10:00"],
    ["12/8 이후 한노키 상부만 활주 가능 · 고속 페어 아래 하부 폐쇄 · 이브 곤돌라·한노키 고속 페어 운행","From Dec 8 only upper Hannoki open for skiing · Slopes below the high-speed pair lift closed · Eve gondola and Hannoki high-speed pair lift operating"],
    ["12/5 이후 운영 · 그랑프리 코스·알프스 제3리프트 추가 · 곤돌라 08:15~15:30 · 하산 코스 하부 폐쇄","Operations from Dec 5 · Grand Prix course and Alps No.3 lift added · Gondola 08:15–15:30 · Lower descent course closed"],
    ["임시 휴업 후속 안내 · 스키장 영업 재개 전까지 셔틀버스도 미운행 · 재개일 추후 공지","Temporary closure update · Shuttle buses also suspended until ski operations resume · Reopening date to be announced"],
    ["한국","Korea"],
    ["일본","Japan"],
    ["슬로프 확대 계획 · 12월 1주차 아폴로6 · 2주차 제우스3·아테나2 · 기상·제설에 따라 변경","Planned slope expansion · Apollo 6 in week 1 of December · Zeus 3 and Athena 2 in week 2 · Subject to weather and snowmaking"],
    ["12/2부터 슬로프 상태 악화로 임시 휴업 · 강설 후 재개 공지 예정 · 온천 개장도 연기","Temporarily closed from Dec 2 due to deteriorating slope conditions · Reopening after snowfall to be announced · Onsen opening also postponed"],
    ["안전 관리 강화를 위해 쓰가이케 제1·쓰가 제1 페어리프트 운행 중단","Tsugaike No.1 and Tsuga No.1 pair lifts suspended to strengthen safety management"],
    ["12/2 운영 안내 · 한노키 코스·이브 곤돌라·한노키 고속 페어리프트 운영 · 하단 적설 부족 주의","Dec 2 operations · Hannoki course, Eve gondola and Hannoki high-speed pair lift open · Limited snow on lower slopes"],
    ["12/2 활주 구역 확대 · 우사기다이라·구로비시 정오 개방 · 하단 슬로프 미운영","Ski area expanded Dec 2 · Usagidaira and Kurobishi open at noon · Lower slopes closed"],
    ["11/30 이후 운영 · 파노라마·도오미 제1 옆 코스 개방 · 산정~산록 하산 코스 폐쇄 · 곤돌라 08:30~15:00","Operations from Nov 30 · Panorama and course beside Toomi No.1 open · Summit-to-base descent closed · Gondola 08:30–15:00"],
    ["11/24 12:00~16:00 개장 안내 · 제우스 3-1·아테나 3 추가 · 주피터 리프트","Nov 24 opening 12:00–16:00 · Zeus 3-1 plus Athena 3 · Jupiter lift"],
    ["11/24~27 운영 · 곤돌라 08:30~15:00 · 도오미 제1 08:30~16:00 · 하산 코스 중·상급자용 · 상단 초급 코스 폐쇄","Nov 24–27 operations · Gondola 08:30–15:00 · Toomi No.1 08:30–16:00 · Descent for intermediate/advanced skiers · Upper beginner course closed"],
    ["11/24 운영 안내 · 파노라마 활주 가능 · 11/24~26 레스토랑 미운영 · 평일 임시 셔틀 미운행","Nov 24 operations · Panorama open · Restaurants closed Nov 24–26 · No weekday temporary shuttle"],
    ["11/24 08:30 공지 · 강풍으로 관광객 곤돌라 탑승 일시 중단 · 스키·보드 미소지자 대상","Nov 24, 08:30 notice · Sightseeing gondola boarding temporarily suspended due to strong winds · Applies to visitors without skis or snowboards"],
    ["11/23 운영 안내 · 도오미 제1 08:30~16:00 · 곤돌라 08:30~15:00 · 11/24 이후 운영은 추후 공지","Nov 23 operations · Toomi No.1 08:30–16:00 · Gondola 08:30–15:00 · Operations from Nov 24 to be announced"],
    ["11/21 사전 개장 · 11/22 정식 개장 · 파노라마 슬로프 운영","Pre-opening Nov 21 · Grand opening Nov 22 · Panorama slope open"],
    ["11/23 운영 안내 · 파노라마 활주 가능 · 하단 슬로프 미운영 · 곤돌라 08:00~16:00","Nov 23 operations · Panorama open · Lower slopes closed · Gondola 08:00–16:00"],
    ["12/12 개장 예정 · 공식 홈페이지 점검 중 · 운영 소식은 공식 페이스북 안내","Opening planned Dec 12 · Official website under maintenance · Updates on official Facebook"],
    ["예보 안내 · 모델 예측값","Forecast guide · model predictions"],
    ["고도 미확인","Elevation unverified"],
    ["공식 웹캠/사이트 열기","Open official webcam/site"],
    ["삭제","Delete"],
    ["슬로프 지도 닫기","Close slope map"],
    ["공식 슬로프 안내 페이지를 표시하고 있어요. 사이트 정책에 따라 빈 화면이면 아래","Showing the official slope information page. If it is blank, select"],
    ["강설량 순위 예보 기간","Snowfall ranking period"],
    ["스키장 슬로프 지도","Resort slope map"],
    ["선택한 내 지도 삭제","Delete selected uploaded map"],
    ["축소","Zoom out"],
    ["원래 크기","Reset zoom"],
    ["확대","Zoom in"],
    ["공식 슬로프 지도","Official slope map"],
    ["공식 스키장 슬로프 안내","Official resort slope information"],
    ["공식 지도를 불러오지 못했어요. 아래 공식 슬로프 안내 버튼을 눌러 확인해 주세요.","Could not load the official map. Use the official map link below."],
    ["공식 슬로프 안내 페이지를 표시하고 있어요. 사이트 정책에 따라 빈 화면이면 아래 ","Showing the official slope information page. If it is blank, select "],
    ["를 누르세요."," below."],
    ["스키장 이름 약칭","Resort abbreviation"],
    ["웹캠 열기","Open webcam"],
    ["스키장 위치 열기","Open resort location"],
    ["요청 시간초과","Request timed out"],
    ["예상 강설량","Forecast snowfall"],
    ['웹캠 사진을 불러오지 못했어요. 위의 공식 사이트 열기를 눌러주세요.','Unable to load the webcam image. Use Open official site above.'],
    ['※ 공식 사이트의 보안 정책에 따라 앱 안에서 화면이 보이지 않을 수 있습니다.','Some resorts block embedded pages.'],
    ['페이지가 비어 있으면 「공식 사이트 열기」를 사용하세요.','If the page is blank, use “Open official site.”'],
    ['영상 라이브 재생 여부는 각 운영사에 따라 다릅니다.','Each resort controls when its live video is available.'],
    ['갱신','Updated'],
    ['저장된 예보','Saved forecast'], ['갱신 중…','Updating…'], ['갱신 실패','Update failed'],
    ['검색','Search resorts'], ['☆ 즐겨찾기','☆ Favorites'],
    ['현재 필터에 맞는 검색 결과가 없어요.','No results match the current filters.'],
    ['한국','Korea'], ['일본','Japan'], ['전체','All'],
    ['웹캠 있는 곳만','With webcams'], ['스키장 정렬 선택','Resort sorting'],
    ['예상 강설량순','Snowfall'], ['눈 예보 기간','Forecast period'],
    ['현재: 기본 순서','Current: default order'], ['현재: 예상 강설량순','Current: sorted by forecast snowfall'],
    ['3일·7일을 누르면 예상 강설량순이 자동 적용돼요.','Select 3 or 7 days to sort by forecast snowfall.'],
    ['3일·7일 선택 시 예상 강설량순 정렬이 자동 적용돼요.','Select 3 or 7 days to sort by forecast snowfall.'],
    ['예상 강설량 합산 기간','Snowfall forecast period'], ['카드 열 수','Card columns'],
    ['3열 보기','3 columns'], ['2열 보기','2 columns'], ['1열 보기','1 column'],
    ['⌖ 지도','⌖ Map'], ['스키장 지도','Resort map'], ['스키장 위치 목록','Resort locations'],
    ['스키 슬로프 미운영','Ski slopes closed'], ['11/16 공식 현황','Official status on 11/16'],
    ['시즌 개장','Season opened'], ['개장 예정','Opening scheduled'], ['운영 정보 미확인','Operating status unverified'],
    ['오늘 개장 공지','Opening announced for today'], ['공지된 개장일','Announced opening date'],
    ['개장 목표','Target opening'], ['개장일 공식 확인 대기','Awaiting an official opening date'],
    ['제설 중 · 개장일 공식 확인 대기','Snowmaking underway · Awaiting an official opening date'],
    ['11월 28일 개장 목표','Target opening Nov 28'],
    ['공식 운영 정보','Official operating info'],
    ['주간 운영시간','Day hours'], ['운영시간','Hours'], ['공식 확인','Check site'], ['미운영','Closed'], ['미확인','Unverified'],
    ['대형 스키장·통합 구역','Large resorts and shared-pass areas'], ['기타 스키장','Other resorts'],
    ['지도를 불러오는 중…','Loading map…'], ['표시할 스키장 위치가 없어요.','No resort locations to show.'],
    ['지도 배경을 불러오지 못했어요. 핀이나 아래 목록에서 위치를 열 수 있어요.','The basemap is unavailable. Open a location from a marker or the list below.'],
    ['지도를 불러오지 못했어요. 아래 목록에서 위치를 열 수 있어요.','The map could not load. Open a location from the list below.'],
    ['맨 아래 예상 강설량 순위로 이동','Jump to snowfall rankings'], ['맨 아래','Bottom'], ['맨 위','Top'],
    ['카드 보기','Card view'], ['간단 보기','List view'], ['지역 필터','Region filters'],
    ['현재 기온','Current temperature'], ['오늘 예상','Today'],
    ['현재 눈 오는 곳 · 강설량순','Snowing now · sorted by snowfall'],
    ['현재 비 오는 곳 · 강수량순','Raining now · sorted by precipitation'],
    ['조건에 맞는 스키장이 없습니다.','No resorts match your filters.'],
    ['필터 초기화','Reset filters'], ['즐겨찾기 추가','Add to favorites'], ['즐겨찾기 해제','Remove from favorites'],
    ['즐겨찾기 저장 실패 · 브라우저 저장소 확인','Could not save favorites. Check browser storage.'],
    ['예상 강설량 상위 30곳','Top 30 Snowfall Forecasts'], ['시즌 누적 강설량 상위 30곳','Top 30 Season Snowfall Totals'],
    ['인터넷 연결이 끊겼습니다. 연결되면 자동으로 다시 조회합니다.', 'Offline. Weather will refresh when you reconnect.'],
    ['날씨를 받아오지 못했습니다. 잠시 후 자동으로 다시 조회합니다.', 'Weather is temporarily unavailable. Retrying shortly.'],
    ['아직 기록된 강설량이 없습니다.','No snowfall recorded yet.'],
    ['자료를 불러오는 중이거나 현재 제공되지 않습니다.','Data is loading or unavailable.'],
    ['현재 지면 적설 깊이 모델값 · 현장 실측 아님','Modeled snow depth · not measured on site'],
    ['이전 자료','Previous data'], ['이전 예보','Previous forecast'], ['영업 종료 안내 · 참고용','Closed · for reference'],
    ['현재 날씨 새로고침','Refresh current weather'], ['현재 날씨를 조회 중입니다.','Refreshing current weather…'],
    ['30초 뒤에 다시 새로고침할 수 있습니다.','You can refresh again in 30 seconds.'],
    ['날씨 서버 요청 제한으로 잠시 후 다시 시도해 주세요.','Weather service rate limit reached. Try again shortly.'],
    ['이미 날씨를 조회 중입니다.','A weather refresh is already running.'],
    ['새로 받아온 날씨가 없습니다.','No new weather data was received.'],
    ['날씨 확인 중…','Loading weather…'], ['날씨 서버 연결 대기','Waiting for weather service'],
    ['날씨 자료 부족','Weather data unavailable'], ['자료 없음','No data'], ['자료 확인 중 또는 없음','Loading or unavailable'],
    ['맑음','Clear'], ['구름 조금','Partly cloudy'], ['흐림','Cloudy'], ['안개','Fog'],
    ['이슬비','Drizzle'], ['비','Rain'], ['눈','Snow'], ['소나기','Showers'], ['뇌우','Thunderstorms'],
    ['날씨','Weather'], ['바람','Wind'], ['강풍','Strong wind'],
    ['공식 웹캠 페이지','Official webcam page'], ['공식 사이트 열기','Open official site'],
    ['공식 홈페이지 열기','Open official website'], ['공식 홈페이지','Official website'],
    ['홈페이지 미등록','Website unavailable'], ['웹캠 링크 미등록','Webcam link unavailable'],
    ['웹캠 정보 미확인','Webcam unavailable'], ['웹캠 보기','Open webcam'],
    ['웹캠 페이지 열기','Open webcam page'], ['웹캠 링크 열기','Open webcam link'],
    ['웹캠 이미지','Webcam image'], ['웹캠 사진 · 5분 간격 갱신','Webcam image · refreshes every 5 min'],
    ['사진 표시 실패 · 웹캠 열기','Image unavailable · open webcam'],
    ['영상이 안 보이거나 연결이 거부되면 「공식 사이트 열기」를 눌러주세요. 외부 사이트의 삽입 차단은 앱에서 해제할 수 없습니다.','If the video is unavailable, select “Open official site.” Some sites block embedded playback.'],
    ['닫기','Close'], ['나가기','Exit'], ['공식 지도 열기','Open official map'],
    ['슬로프 지도 열기','Open slope map'], ['슬로프 지도 검색 결과 열기','Open slope map search results'],
    ['슬로프 지도 검색','Search for slope map'], ['슬로프 지도','Slope map'], ['슬로프맵','Slope map'],
    ['저장된 지도가 없어요. ＋ ADD MAP을 눌러 지도를 추가할 수 있어요.','No saved map. Select + ADD MAP to add one.'],
    ['UPLOAD IMAGE를 눌러 이 탭에 넣을 지도를 선택해 주세요.','Select UPLOAD IMAGE to choose a map for this tab.'],
    ['PNG, JPG, WEBP, GIF, AVIF 이미지를 선택해 주세요.','Choose a PNG, JPG, WebP, GIF, or AVIF image.'],
    ['25 MB 이하 이미지를 선택해 주세요.','Choose an image up to 25 MB.'],
    ['이미 추가한 지도예요.','This map has already been added.'],
    ['이 스키장에 지도를 추가할까요?','Add this map to the resort?'],
    ['추가한 지도는 이 브라우저에 저장돼요.','The map is saved in this browser.'],
    ['지도를 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.','Could not save the map. Check browser storage.'],
    ['에 추가한 지도를 삭제할까요?',' — delete the uploaded map?'],
    ['지도를 삭제하지 못했어요.','Could not delete the map.'],
    ['16일 예보 보기','16-day forecast'], ['16일 날씨 예보 보기','View 16-day forecast'], ['눌러서 16일 날씨 보기','Tap for the 16-day forecast'],
    ['스키장 16일 날씨 예보','Resort 16-day forecast'], ['16일 날씨','16-day forecast'],
    ['오늘부터 최대 16일 · 현지 날짜 기준','Up to 16 days from today · resort local dates'],
    ['한국 스키장','Korean resort'], ['일본 스키장','Japanese resort'],
    ['기상청 실측 자료 아님','Model forecast · not a weather station reading'],
    ['Open-Meteo 제공 GFS 예보','GFS forecast via Open-Meteo'],
    ['Open-Meteo 제공','Provided by Open-Meteo'], ['NOAA GFS 모델 예보','NOAA GFS Model Forecast'],
    ['Open-Meteo 예보 고도 선택','Open-Meteo forecast elevation'], ['GFS 예보 고도 선택','GFS forecast elevation'],
    ['하단','Base'], ['중단','Mid'], ['중간','Mid'], ['상단','Summit'],
    ['실제 고도 확인 여부를 표시합니다','Shows whether the elevation is verified'],
    ['고도별 모델 예보 준비 중','Preparing forecast by elevation'],
    ['모델 기준 고도 확인 중','Checking model elevation'], ['실제 슬로프 고도 미확인 (임시 비교)','Slope elevation unverified (provisional comparison)'],
    ['고도 출처','Elevation source'], ['공식 하단·상단의 중간값(추정)','Estimated midpoint of official elevations'],
    ['공식 안내된 하단·상단 고도','Official base and summit elevations'],
    ['날씨 예보를 불러오는 중…','Loading forecast…'], ['예보 조회 중…','Loading forecast…'],
    ['예보 데이터가 없습니다.','Forecast unavailable.'], ['GFS 예보가 없습니다.','GFS forecast unavailable.'],
    ['GFS 예보를 불러오는 중…','Loading GFS forecast…'], ['GFS 예보를 조회하는 중…','Loading GFS forecast…'],
    ['일반 예보를 조회하는 중…','Loading standard forecast…'], ['일반 예보','Standard forecast'],
    ['GFS 모델 예보','GFS model forecast'], ['다시 조회','Retry'],
    ['두 예보 강설량순 보기','Sort both forecasts by snowfall'], ['두 예보 날짜순 보기','Sort both forecasts by date'],
    ['예상 강설량 많은 날 순으로 보기','Sort by highest snowfall'], ['예상 강설량 집계 중…','Calculating snowfall totals…'],
    ['예상 강설량 자료 없음','Snowfall forecast unavailable'], ['예상 신설량 합계 · 적설 깊이 아님','Total forecast snowfall · not snow depth'],
    ['예상 강설','Forecast snowfall'], ['최고/최저 기온','High/low temperature'],
    ['최대 풍속','Max wind'], ['최대풍속','Max wind'], ['풍속','Wind'],
    ['날씨 예보','Weather forecast'], ['16일 예보','16-day forecast'], ['시간별 예보','Hourly forecast'],
    ['시간별 날씨 보기','View hourly forecast'], ['시간별 날씨','Hourly weather'],
    ['시간별 예보 보기','View hourly forecast'],
    ['시간별 예보 고도 선택','Hourly forecast elevation'],
    ['두 모델의 시간별 예보 불러오는 중…','Loading hourly forecasts for both models…'],
    ['이 날짜의 시간별 예보를 불러오지 못했어요.','Could not load the hourly forecast for this date.'],
    ['기준 고도를 불러오지 못했어요. 다른 높이를 선택한 뒤 다시 시도해 주세요.','Could not load the base elevation. Try selecting another elevation.'],
    ['지난 6일 · 모델 자료 (cm)','Past 6 days · model data (cm)'],
    ['예보 날짜를 누르면 시간별 예보 비교','Tap a date to compare hourly forecasts'],
    ['7일 예보로 접기 ▴','Collapse to 7 days ▴'], ['16일 예보 펼치기 ▾','Expand to 16 days ▾'], ['16일 예보 펼치기','Open 16-day forecast'],
    ['일일 조회 한도 초과 · 자료 없음','Daily request limit reached · Data unavailable'], ['강설량 자료를 불러오지 못했어요','Snowfall data unavailable'], ['강설량 다시 조회','Retry snowfall forecast'], ['강설량 조회 중…','Loading snowfall forecast…'],
    ['날짜별 24시간 날씨','24-hour forecast by date'], ['24시간 예보 불러오는 중…','Loading 24-hour forecast…'],
    ['현지 시간 기준 · 시간별 예상 강설량(cm), 강수량(mm), 풍속(m/s) · 공식 실측 적설 깊이와 다름','Resort local time · hourly forecast snowfall (cm), precipitation (mm), and wind speed (m/s). Snowfall differs from measured snow depth.'],
    ['시간별 날씨를 불러오지 못했어. 인터넷 연결이나 예보 제공 기간을 확인해 줘.','Could not load hourly weather. Check your connection or try a different forecast date.'],
    ['시간별 예보가 없습니다.','Hourly forecast unavailable.'], ['불러오는 중…','Loading…'],
    ['강설 예보 안내','Snowfall forecast guide'],
    ['8일 이후에는 눈이 올 시기와 양이 크게 달라질 수 있어요.','Beyond a week, the timing and amount of snowfall can change considerably.'],
    ['일본 기상청(JMA)','Japan Meteorological Agency (JMA)'], ['한국 기상청(KMA)','Korea Meteorological Administration (KMA)'],
    ['공식 예보 비교','Compare official forecast'],
    ['고도별 신설량은 모델 추정치예요. 인근 관측소에서 측정한 적설은 ‘현재 상황’에서 확인하세요.','Snowfall by elevation is a model estimate. See Current conditions for snow depth measured at a nearby station.'],
    ['고도별 신설량은 모델 추정치예요.','Snowfall by elevation is a model estimate.'],
    ['❄️ 강설 예보 안내','❄️ About snowfall forecasts'],
    [' · 3일 뒤부터는 눈이 올 시기와 양이 달라질 수 있고, 8일 뒤부터는 큰 흐름만 참고하세요.',' · From 3 days out the timing and amount of snow can change; from 8 days out, use it only as a rough trend.'],
    ['고도별 눈·비 양은 예보 모델로 계산한 값이에요. 실측이 아니에요.','Snow and rain by elevation are calculated from forecast models, not measured.'],
    ['SNOW EYE 자체 예보(ECMWF 9km · 처음 3일은 일본 기상청 MSM 5km와 평균 · 하루 2번 갱신)','SNOW EYE forecast (ECMWF 9 km · first 3 days averaged with JMA MSM 5 km · updated twice daily)'],
    ['기상청 관측과 비교해 배운 보정','Correction learned from weather-station observations'],
    ['이미 지난 날 · 그때 가장 최근 예보의 값(실측 아님)','Past date · value from the latest forecast at the time (not measured)'],
    ['지난 3일(그때 예보)','Past 3 days (forecast at the time)'],
    ['리프트 위치·지형 자료로 추정한 고도예요 (스키장 공식 고도 확인 전)','Estimated from lift locations and terrain (official elevation not yet confirmed)'],
    [' · 추정 고도',' · estimated'],
    ['요청 제한(HTTP 429) · 날씨 제공처에서 잠시 조회를 막았어요.','Request limit reached (HTTP 429). Try again shortly.'],
    ['응답 시간초과 · 날씨 서버가 응답하지 않았어요.','The weather service timed out.'],
    ['날씨 서버 연결 실패 · 잠시 후 다시 확인해 주세요.','Could not connect to the weather service. Try again shortly.'],
    ['예보 요청 오류 · 현재 위치의 데이터를 가져오지 못했어요.','The forecast is unavailable for this location.'],
    ['날씨 데이터 연결 실패 · 인터넷 또는 예보 서버 상태를 확인해 주세요.','Weather data unavailable. Check your connection or try again later.'],
    ['현재 확인된 눈 오는 스키장이 없어요.','No resorts with confirmed snowfall right now.'],
    ['현재 확인된 비 오는 스키장이 없어요.','No resorts with confirmed rainfall right now.'],
    ['조회되는 곳부터 표시됩니다.','Results appear as weather loads.'],
    ['현재 눈·비 정보를 확인 중이에요.','Checking current snow and rain.'],
    ['강설량 조회에 실패했어요. 실패한 스키장만 자동으로 다시 조회해요.','Could not load snowfall forecasts. Failed requests will retry automatically.'],
    ['강설량 예보 자료가 없어 스키장 순서는 바뀌지 않아요.','Resort order stays the same while snowfall forecasts are unavailable.'],
    ['선택한 기간에 모든 스키장의 예상 신설량이 0cm예요.','The forecast shows 0 cm of new snow at all resorts for the selected period.'],
    ['스키장들의 예상 강설량이 같아 순서가 그대로예요.','Resort order stays the same because snowfall totals are equal.'],
    ['예상 신설량 0cm','0 cm of new snow'], ['동일한 예보','Identical forecasts'],
    ['일부 조회 완료','Partially loaded'], ['서버 대기 중','Waiting for server'],
    ['누락된 곳은 뒤로 표시','Resorts without data appear last'],
    ['재시도 예정','Retry scheduled'], ['정렬 완료','Sorted'],
    ['현재 날씨 출처','Current weather source'], ['제공처 제한 또는 연결 오류 · 진단:','Provider limit or connection error · diagnostics:'],
    ['시간별 강설','Hourly snowfall'], ['강수량','Precipitation'], ['강설량','Snowfall'],
    ['SNOW EYE 로고','SNOW EYE logo'], ['시간','Time'], ['기온','Temperature'],
    ['이 날짜의 시간별 예보가 없습니다.','No hourly forecast for this date.'],
    ['※ v3.8: 자동 수집기는 GitHub Actions에서 별도 실행됩니다. 현재 실제 관측값은 미연동이며 정확도 점수는 제공하지 않습니다.','The data collector runs separately. Station observations and accuracy scores are currently unavailable.'],
    ['※ 공식 사이트의 보안 정책에 따라 앱 안에서 화면이 보이지 않을 수 있습니다. 페이지가 비어 있으면 「공식 사이트 열기」를 사용하세요. 영상 라이브 재생 여부는 각 운영사에 따라 다릅니다.','Some resorts block embedded pages. If the page is blank, use “Open official site.” Each resort controls when its live video is available.'],
    ['실험 기능 · 직접 영상 주소로 재생','Experimental · play a direct video URL'],
    ['공식 페이지와 별개로, 공개된 영상 주소(.m3u8 / .mp4)가 있을 때만 재생을 시도합니다.','Use a public .m3u8 or .mp4 URL to try direct playback.'],
    ['직접 영상 주소','Direct video URL'], ['영상 재생 시도','Try playback'], ['중지','Stop'],
    ['주소를 입력하기 전에는 공식 웹캠 페이지 보기만 사용합니다.','Use the official webcam page until you enter a stream URL.'],
    ['재생 중지됨','Playback stopped'], ['영상 재생 중','Playing'],
    ['올바른 http(s) 영상 주소를 입력하세요.','Enter a valid HTTP or HTTPS video URL.'],
    ['재생 연결 중… (CORS/접근 제한이 있으면 실패할 수 있습니다)','Connecting… (CORS or access restrictions may prevent playback)'],
    ['스트림 연결 실패: 접근 제한, CORS 또는 송출 중단 가능','Stream unavailable due to access restrictions, CORS, or an offline feed.'],
    ['이 브라우저에서는 HLS 재생 엔진을 사용할 수 없습니다.','HLS playback is unavailable in this browser.'],
    ['영상 재생 실패: 주소 또는 접근 권한을 확인하세요.','Playback failed. Check the URL and access permissions.'],
    ['슬로프 실측 아님','Not measured on the slopes'],
    ['앞으로 ','Next '], ['일간 예상되는 새 눈의 양이 많은 순서 · Open-Meteo 예보 · 현재 쌓인 눈 높이가 아니에요. 조회 오류 시 순위가 정확하지 않을 수 있어요.',' days · ranked by forecast new snowfall from Open-Meteo. Rankings may be incomplete when data is unavailable.'],
    ['https://.../live.m3u8 또는 .mp4','https://.../live.m3u8 or .mp4'],
    ['조회 중','Loading'], ['예상 강설량을 조회하고 있어요. 성공한 스키장부터 순위에 반영됩니다.','Loading snowfall forecasts. Resorts appear in the rankings as data arrives.'],
    ['예보 서버 요청 제한으로 대기 중이에요. 기존 자료가 없으면 순위를 표시하지 않아요.','Waiting for the forecast service. Rankings appear when data is available.'],
    ['웹캠 영상은 공식 페이지에서 확인할 수 있습니다','Watch the webcam on the official site'],
    ['웹캠 주소 오류 · 이전 사진 표시 중','Webcam unavailable · showing previous image'],
    ['웹캠 주소 오류 · 원본 열기','Webcam unavailable · open original image'],
    ['사진 갱신 실패 · 이전 사진 표시 중','Image refresh failed · showing previous image'],
    ['사진 표시 실패 · 원본 열기','Image unavailable · open original image'],
    ['MET Norway 대체 예보','Backup forecast from MET Norway'],
    ['이전 날씨','Previous weather'], ['자료 부족','Data unavailable'],
    ['현재 기온 자료가 없어 16일 예보로 이동할 수 있습니다','Current temperature unavailable. Open the 16-day forecast.'],
    ['공식 관측소 참고값 준비 중','Loading official station readings'],
    ['인근 공식 관측소 참고값 · 슬로프 실측 아님 · 연결 후보 검토 중','Nearby official station readings · not measured on the slopes · sources under review'],
    ['인근 공식 관측소 참고값 대기 · 유효한 최근 관측 없음','Waiting for nearby station readings · no valid recent observations'],
    ['1시간 강수','Hourly precipitation'], ['하쿠바','Hakuba'], ['오타리','Otari'], ['굿찬','Kutchan'], ['니세코','Niseko'], ['관측소','Station'],
    ['월요일','Mon'], ['화요일','Tue'], ['수요일','Wed'], ['목요일','Thu'], ['금요일','Fri'], ['토요일','Sat'], ['일요일','Sun']
  ]);
  for (const [korean, english] of [
  [
    "지난 시즌 2026년 1월 5일 제1리프트부터 개장 · 26/27 개장일 미확인",
    "Last season opened Jan 5, 2026 with Lift 1 · 26/27 opening date unverified"
  ],
  [
    "지난 시즌 12월 29일~3월 8일 운영 · 26/27 개장일 미확인",
    "Last season operated Dec 29–Mar 8 · 26/27 opening date unverified"
  ],
  [
    "나나오시 자료에서 2025년 3월 페어리프트 복구 완료 확인 · 26/27 개장일 미확인",
    "Nanao City confirmed pair lift repairs completed in Mar 2025 · 26/27 opening date unverified"
  ],
  [
    "26/27 스키스쿨 수강생 모집 시작 · 개장일 미확인",
    "26/27 ski school registration open · Opening date unverified"
  ],
  [
    "10월 13일 운영 인력 모집 공지 · 26/27 개장일 미확인",
    "Seasonal staff recruitment announced Oct 13 · 26/27 opening date unverified"
  ],
  [
    "지난 시즌 기온 상승으로 3월 22일 영업 종료 · 26/27 개장일 미확인",
    "Last season ended Mar 22 due to warm weather · 26/27 opening date unverified"
  ],
  [
    "26/27 시즌 안내 및 리프트권 할인 정보 공개 · 개장일 미확인",
    "26/27 season information and lift ticket discounts published · Opening date unverified"
  ],
  [
    "2027년 갓산 여름 스키 리프트권 할인 안내 · 개장일 미확인",
    "2027 Gassan summer skiing lift ticket discount announced · Opening date unverified"
  ],
  [
    "지자체 안내 기준 화·목·토 야간 운영 · 26/27 개장일 미확인",
    "Municipal information lists Tue, Thu and Sat night skiing · 26/27 opening date unverified"
  ],
  [
    "지난 시즌 제2리프트 고장으로 운행 중단 · 26/27 재개 및 개장일 미확인",
    "Lift 2 was suspended last season due to a fault · 26/27 reopening and opening date unverified"
  ],
  [
    "지난 시즌 적설 부족으로 3월 22일 영업 종료 · 26/27 개장일 미확인",
    "Last season ended Mar 22 due to insufficient snow · 26/27 opening date unverified"
  ],
  [
    "지난 시즌 3월 1일 영업 종료 · 26/27 개장일 미확인",
    "Last season ended Mar 1 · 26/27 opening date unverified"
  ],
  [
    "지난 시즌 적설 부족으로 2월 25일 영업 종료 · 26/27 개장일 미확인",
    "Last season ended Feb 25 due to insufficient snow · 26/27 opening date unverified"
  ],
  [
    "지난 시즌 슬로프 상태 악화로 2월 22일 영업 종료 · 26/27 개장일 미확인",
    "Last season ended Feb 22 due to deteriorating slope conditions · 26/27 opening date unverified"
  ],
  [
    "운영사 안내 기준 12월 하순~3월 하순 · 26/27 날짜 미확인",
    "Operator lists late December–late March · 26/27 dates unverified"
  ],
  [
    "운영사 안내 기준 12월 하순~3월 중순 · 26/27 날짜 미확인",
    "Operator lists late December–mid-March · 26/27 dates unverified"
  ],
  [
    "26/27 스키스쿨 안내서 공개 · 스키장 개장일 미확인",
    "26/27 ski school brochure published · Resort opening date unverified"
  ],
  [
    "26/27 겨울 시즌 운영 인력 모집 공지 · 개장일 미확인",
    "26/27 winter seasonal staff recruitment announced · Opening date unverified"
  ],
  [
    "26/27 얼리버드 리프트권 안내 · 개장일 미확인",
    "26/27 early-bird lift tickets announced · Opening date unverified"
  ],
  [
    "12월경 적설 상황에 따라 이번 시즌 일정 발표 예정",
    "Season schedule expected around December, depending on snow"
  ],
  [
    "시 운영 기준 12월 하순~3월 초 주말·공휴일 · 이번 시즌 날짜 미확인",
    "Municipal schedule lists late December–early March weekends and holidays · This season's dates unverified"
  ],
  [
    "26/27 리프트권·시즌권 요금 공개 · 개장일 미확인",
    "26/27 lift ticket and season pass prices published · Opening date unverified"
  ],
  [
    "장기 휴업 · 재개 일정 미확인",
    "Long-term suspension · Reopening date unverified"
  ],
  [
    "12월 26~29일 알파인 대회 예정 · 일반 개장일 미확인",
    "Alpine races scheduled Dec 26–29 · Public opening date unverified"
  ],
  [
    "2019/20 시즌을 끝으로 영업 종료",
    "Operations ended after the 2019/20 season"
  ],
  [
    "시가고원 공통권 12월 5일~5월 5일 · 개별 운영일 미확인",
    "Shiga Kogen shared pass valid Dec 5–May 5 · Individual resort dates unverified"
  ],
  [
    "12월~3월 곤돌라 동계 휴업",
    "Gondola closed for winter from December to March"
  ],
  [
    "리프트 철거 · 눈놀이와 초보자용 무빙워크 운영 시설",
    "Ski lift removed · Snow play and beginner conveyor facility"
  ],
  [
    "26/27 맥어스 재팬 공통 시즌권 참여 · 개장일 미확인",
    "Participating in the 26/27 Mac Earth Japan season pass · Opening date unverified"
  ],
  [
    "시설 정보 정정 · 해안 오토캠핑장",
    "Facility information corrected · Coastal vehicle campsite"
  ],
  [
    "칸나베 고원 지역 · 스키장별 개장일 상이",
    "Kannabe Highlands area · Opening dates vary by resort"
  ],
  [
    "12월 하순 개장 예정",
    "Opening scheduled for late December"
  ],
  [
    "스키장 운영 종료 · 시설 철거",
    "Ski operations ended · Facilities removed"
  ],
  [
    "스키장 운영 종료 · 현재 키스게다이라 공원",
    "Ski operations ended · Now Kisugedaira Park"
  ],
  [
    "11월 21일 시즌권 판매 시작 · 개장일 미확인",
    "Season pass sales start Nov 21 · Opening date unverified"
  ],
  [
    "스키 리프트 철거 · 스키장 미운영",
    "Ski lift removed · Ski area closed"
  ],
  [
    "수해로 중·상급 및 일부 코스 운영 중단 · 시즌 개장일 미확인",
    "Flood damage suspended intermediate, advanced and some other runs · Season opening date unverified"
  ],
  [
    "12월 중 개장 일정 안내 예정 · 적설에 따라 변동",
    "Opening schedule expected in December · Subject to snow conditions"
  ],
  [
    "시 운영 기준 12월 26일~3월 21일 · 시즌 공지 미확인",
    "Municipal schedule lists Dec 26–Mar 21 · Season announcement unverified"
  ],
  [
    "12월~5월 초 공통 시즌권 이용 예정 · 스키장별 운영일 상이",
    "Shared season pass expected December–early May · Individual resort dates vary"
  ],
  [
    "스키장 운영 종료 · 부지 용도 변경",
    "Ski operations ended · Site repurposed"
  ],
  [
    "26/27 리프트·렌탈 요금 공개 · 개장일 미확인",
    "26/27 lift and rental prices published · Opening date unverified"
  ],
  [
    "11월 하순 시즌 안내 공개 예정 · 개장일 미확인",
    "Season information expected in late November · Opening date unverified"
  ],
  [
    "26/27 리프트권 요금 공개 · 개장일 미확인",
    "26/27 lift ticket prices published · Opening date unverified"
  ],
  [
    "26/27 얼리버드 시즌권 접수 안내 · 개장일 미확인",
    "26/27 early-bird season pass applications announced · Opening date unverified"
  ],
  [
    "2호 리프트 시즌 운휴 · 스키장 개장일 추후 공지",
    "Lift 2 closed for the season · Resort opening date to be announced"
  ],
  [
    "12월 초 개장 예정",
    "Opening scheduled for early December"
  ],
  [
    "12/11 프리시즌 개장 예정 · 4/11 폐장 예정",
    "Pre-season opening scheduled Dec 11 · Closing scheduled Apr 11"
  ],
  [
    "12월 중순 개장 예정 · 적설 상황에 따라 변동",
    "Opening scheduled for mid-December · Subject to snow conditions"
  ],
  [
    "11/21 프리오픈 예정 · 4/18 폐장 예정",
    "Pre-opening scheduled Nov 21 · Closing scheduled Apr 18"
  ],
  [
    "12월 중순 개장 예정 · 3/28 폐장 예정",
    "Opening scheduled for mid-December · Closing scheduled Mar 28"
  ],
  [
    "웨스트 구역 12/19 개장 예정 · 3/22 폐장 예정",
    "West area opening scheduled Dec 19 · Closing scheduled Mar 22"
  ],
  [
    "12/26 개장 예정 · 3월 초 폐장 예정",
    "Opening scheduled Dec 26 · Closing scheduled early March"
  ],
  [
    "북쪽 11/28 개장 예정 · 5/9 폐장 예정 / 남쪽 12/12 개장 예정 · 4/4 폐장 예정",
    "North opens Nov 28, closes May 9 / South opens Dec 12, closes Apr 4 (scheduled)"
  ],
  [
    "11/14 개장 연기 · 11/20 프리오픈 예정",
    "Nov 14 opening postponed · Pre-opening scheduled Nov 20"
  ],
  [
    "12월 중 개장 예정 · 3월 초 폐장 예정",
    "Opening scheduled in December · Closing scheduled early March"
  ],
  [
    "12월 18일 개장 · 3월 하순 폐장 예정",
    "Opening Dec 18 · Closing scheduled late March"
  ],
  [
    "12월 개장 예정",
    "Opening scheduled in December"
  ],
  [
    "11월 14일 개장 연기 · 11월 20일 프리오픈 예정",
    "Nov 14 opening postponed · Pre-opening scheduled Nov 20"
  ],
  [
    "12월 중순 개장 · 3월 22일 폐장 예정",
    "Opening mid-December · Closing scheduled Mar 22"
  ],
  [
    "12월 초 개장 · 3월 31일 폐장 예정",
    "Opening early December · Closing scheduled Mar 31"
  ],
  [
    "11월 28일 첫 개장 · 1월 3일 운영 종료 · 3월 하순 재개장 · 5월 5일 최종 폐장 예정",
    "Initial opening Nov 28 · Closes Jan 3 · Reopens late March · Final closing scheduled May 5"
  ],
  [
    "12월 하순 개장 · 3월 하순 폐장 예정",
    "Opening late December · Closing scheduled late March"
  ],
  [
    "12월 18일 프리오픈 · 12월 19일 정식 개장 예정",
    "Pre-opening Dec 18 · Full opening scheduled Dec 19"
  ],
  [
    "12월 하순 개장 예정 · 3월 폐장 예정",
    "Opening scheduled late December · Closing scheduled in March"
  ],
  [
    "12월 하순 이후 개장 예정",
    "Opening scheduled from late December"
  ],
  [
    "12월 12일 개장 예정 · 3월 28일까지 정규 운영 · 4월 주말 및 공휴일 운영 예정",
    "Opening scheduled Dec 12 · Regular operations through Mar 28 · April weekends and holidays planned"
  ],
  [
    "12월 25일 개장 예정 · 3월 폐장 예정",
    "Opening scheduled Dec 25 · Closing scheduled in March"
  ],
  [
    "12월 중순 개장 예정",
    "Opening scheduled for mid-December"
  ],
  [
    "12월 19일~3월 22일 리프트권 이용 예정 기간",
    "Lift tickets expected to be valid Dec 19–Mar 22"
  ],
  [
    "12월 하순~3월 초 운영 예정 · 주말·공휴일 및 12월 30일~1월 3일",
    "Operations planned late December–early March · Weekends, holidays and Dec 30–Jan 3"
  ],
  [
    "12월 12일~3월 28일 운영 예정 · 지정 영업일만 운영",
    "Operations planned Dec 12–Mar 28 · Designated operating days only"
  ],
  [
    "11월 말 개장 목표",
    "Target opening in late November"
  ],
  [
    "12월 4일 개장 목표",
    "Target opening Dec 4"
  ],
  [
    "12월 12일~3월 31일 리프트권 이용 예정 기간",
    "Lift tickets expected to be valid Dec 12–Mar 31"
  ],
  [
    "12월 하순 개장 예정 · 적설 상황에 따라 변동",
    "Opening scheduled for late December · Subject to snow conditions"
  ],
  [
    "11월 28일 개장 · 구역별 폐장일 상이 · 최종 5월 5일 예정",
    "Opening Nov 28 · Area closing dates vary · Final closing scheduled May 5"
  ],
  [
    "12월 12일 이후 적설 상황에 따라 개장 예정",
    "Opening scheduled from Dec 12, depending on snow conditions"
  ],
  [
    "12월 11일 로프웨이 운행 재개 예정 · 스키 개장일 미정",
    "Ropeway service scheduled to resume Dec 11 · Ski opening date to be announced"
  ],
  [
    "2024년 3월 10일 영업 종료 · 26/27 시즌 미운영",
    "Operations ended Mar 10, 2024 · Closed for 26/27"
  ],
  [
    "2024년 3월 영업 종료 · 26/27 시즌 미운영",
    "Operations ended in March 2024 · Closed for 26/27"
  ],
  [
    "개장 준비 중 · 준비 완료 후 개장",
    "Preparing to open · Opening once preparations are complete"
  ],
  [
    "26/27 시즌 휴장 · 설비 교체",
    "Closed for 26/27 · Equipment replacement"
  ],
  [
    "26/27 시즌 휴장",
    "Closed for the 26/27 season"
  ],
  [
    "12월 19일~3월 28일 얼리버드 리프트권 이용 예정",
    "Early-bird lift tickets expected to be valid Dec 19–Mar 28"
  ],
  [
    "26/27 시즌 스키·스노보드 예약 접수 · 개장일 미확인",
    "26/27 ski and snowboard reservations open · Opening date unverified"
  ],
  [
    "스키장 휴장 중 · 재개장 일정 미확인",
    "Ski area suspended · Reopening date unverified"
  ],
  [
    "2023년 시즌을 끝으로 영업 종료",
    "Operations ended after the 2023 season"
  ],
  [
    "2020년 영업 종료",
    "Operations ended in 2020"
  ],
  [
    "26/27 효고 공통 시즌권 참여 · 개장일 미확인",
    "Participating in the 26/27 Hyogo shared season pass · Opening date unverified"
  ],
  [
    "11월 28~29일 얼리버드 시즌권 판매 · 개장일 미확인",
    "Early-bird season passes on sale Nov 28–29 · Opening date unverified"
  ],
  [
    "26/27 얼리버드 시즌권 안내 · 개장일 미확인",
    "26/27 early-bird season passes announced · Opening date unverified"
  ],
  [
    "무주·오투 통합 시즌권 안내 · 무주 개장일 미확인",
    "Muju–O2 shared season pass announced · Muju opening date unverified"
  ],
  [
    "26/27 X6+ 통합 시즌권 참여 · 개장일 미확인",
    "Participating in the 26/27 X6+ season pass · Opening date unverified"
  ],
  [
    "26/27 시즌 남쪽 구역 운영 중단",
    "South area closed for 26/27"
  ],
  [
    "26/27 입장 방식 변경 · 매표소 개장 전 입장 시 온라인 사전 구매 필요",
    "26/27 entry procedure changed · Advance online purchase required before the ticket office opens"
  ],
  [
    "11/21 부분 개장 · 알프스다이라 파노라마·도오미 일부 활주 가능 · 상단 곤돌라와 알프스 제1리프트는 11/23까지 운행 예정 · 11/24~27 도오미 제1리프트만 운행 예정",
    "Partial opening Nov 21 · Alps-Daira Panorama and part of Toomi open · Gondola and Alps No. 1 lift scheduled through Nov 23 · Toomi No. 1 lift only Nov 24–27"
  ],
  [
    "11/21 부분 개장 · 11/23까지 Line E만 운영 · 47 베이스 곤돌라·시설 휴장, 고류 곤돌라로 진입",
    "Partial opening Nov 21 · Line E only through Nov 23 · Hakuba47 base gondola and facilities closed, access via the Goryu gondola"
  ],
  [
    "11/22(일) 오전 10시 개장 공지 · 기존 11시에서 변경",
    "Opening announced for Nov 22 (Sun) at 10 am · Previously 11 am"
  ],
  [
    "11/22(일) 10:00~16:00 개장 공지",
    "Opening announced for Nov 22 (Sun), 10 am–4 pm"
  ],
  [
    "11/24(화) 낮 12시 조기 개장 예정 · 제우스 3-1 · 11/24~27 리프트 종일권 2천원",
    "Early opening scheduled Nov 24 (Tue) at noon · Zeus 3-1 · Full-day lift tickets KRW 2,000 on Nov 24–27"
  ],
  [
    "26/27 시즌 12월 하순~3월 상순 예정 · 주말·공휴일 및 12/30~1/3 운영",
    "26/27 season planned late December–early March · Weekends, holidays and Dec 30–Jan 3"
  ],
  [
    "26/27 시즌 12/24 개장·3/28 폐장 예정 · 니가타현 공식 관광 안내",
    "26/27 opening Dec 24, closing Mar 28 (scheduled) · Niigata official tourism information"
  ],
  [
    "26/27 기존 회원 시즌권 특별할인 안내 · 개장일 공식 확인 대기",
    "26/27 season pass discount for existing members · Official opening date awaiting confirmation"
  ],
  [
    "지도",
    "Map"
  ],
  [
    "소식",
    "News"
  ],
  [
    "업데이트",
    "Updates"
  ],
  [
    "새 소식이 없습니다.",
    "No updates yet."
  ],
  [
    "눈 알림 켜기",
    "Enable snow alerts"
  ],
  [
    "눈 알림 끄기",
    "Disable snow alerts"
  ],
  [
    "눈알림 켜기",
    "Enable snow alerts"
  ],
  [
    "눈알림 끄기",
    "Disable snow alerts"
  ],
  [
    "눈 알림을 받으려면 브라우저에서 알림을 허용해 주세요.",
    "Allow notifications in your browser to receive snow alerts."
  ],
  [
    "눈 알림 설정을 저장하지 못했어요. 다시 시도해 주세요.",
    "Could not save snow alert settings. Please try again."
  ],
  [
    "업데이트 스크롤",
    "Scroll through updates"
  ],
  [
    "공식 웹캠 주소 복구 · 11/18 카메라 이미지 확인",
    "Official webcam link restored · Camera image checked Nov 18"
  ],
  [
    "공식 웹캠 17개 지점 안내 · 하이원 탑 영상 데이터 수신 확인",
    "17 official webcam locations · High1 Top video data received"
  ],
  [
    "웹캠 공식 통합 주소로 변경 · 현재 지난 시즌 종료 안내",
    "Updated official webcam page · Currently displays last season's closure notice"
  ],
  [
    "관광협회 공식 카메라 페이지 연결 · 실시간 재생 미확인",
    "Official tourism association camera page linked · Live playback unverified"
  ],
  [
    "지자체 공식 카메라 이미지 연결 복구",
    "Municipal camera image link restored"
  ],
  [
    "웹캠 업데이트",
    "Webcam updated"
  ],
  [
    "폐장 예정",
    "Closing scheduled"
  ],
  [
    "개장 ",
    "Opening "
  ],
  [
    "업데이트 창",
    "Updates window"
  ],
  [
    "공지",
    "Notice"
  ],
  [
    "조기 개장 예정",
    "Early opening scheduled"
  ],
  [
    "대한민국",
    "South Korea"
  ],
  [
    "경기",
    "Gyeonggi"
  ],
  [
    "강원",
    "Gangwon"
  ],
  [
    "전북",
    "Jeonbuk"
  ],
  [
    "경남",
    "Gyeongnam"
  ]
]) phrases.set(korean, english);
  for (const [korean, english] of [
  [
    "공식 웹캠",
    "Official webcam"
  ],
  [
    "공식 라이브캠 5개 지점",
    "5 official live camera locations"
  ],
  [
    "공식 웹캠 페이지 · 시즌 중 송출",
    "Official webcam page · Available during the season"
  ],
  [
    "공식 슬로프 웹캠",
    "Official slope webcam"
  ],
  [
    "스키장 소개 페이지 내 슬로프 웹캠 메뉴 · 영상 재생 미검증",
    "Webcam menu on the resort's slope page · Playback unverified"
  ],
  [
    "공식 온라인캠",
    "Official online camera"
  ],
  [
    "슬로프별 온라인캠 · 시즌 중 송출",
    "Slope cameras · Available during the season"
  ],
  [
    "공식 영상 페이지",
    "Official video page"
  ],
  [
    "공식 페이지 연결 (재생 미검증)",
    "Official page linked (playback unverified)"
  ],
  [
    "연결 페이지",
    "Linked page"
  ],
  [
    "공식 슬로프 영상",
    "Official slope video"
  ],
  [
    "공식 실시간 슬로프 페이지",
    "Official live slope page"
  ],
  [
    "G슬로프 페이지 연결 (앱 내 재생 미검증)",
    "G slope page linked (in-app playback unverified)"
  ],
  [
    "설천봉 등 카메라 선택 (앱 내 재생 미검증)",
    "Select Seolcheonbong and other cameras (in-app playback unverified)"
  ],
  [
    "웹캠 페이지",
    "Webcam page"
  ],
  [
    "공식 홈페이지 (웹캠 미확인)",
    "Official website (webcam unverified)"
  ],
  [
    "공식 홈페이지 연결 · 웹캠 미확인",
    "Official website linked · Webcam unverified"
  ],
  [
    "공식 라이브캠 연결",
    "Official live camera linked"
  ],
  [
    "웹캠 미확인",
    "Webcam unverified"
  ],
  [
    "웹캠 링크 확인 전",
    "Webcam link pending verification"
  ],
  [
    "공식 링크 확인 전",
    "Official link pending verification"
  ],
  [
    "공식 웹캠 링크 확인 전",
    "Official webcam link pending verification"
  ],
  [
    "2026/27 시즌 휴업 발표 · 공식 홈페이지 연결 · 웹캠 미확인",
    "2026/27 suspension announced · Official website linked · Webcam unverified"
  ],
  [
    "공식 홈페이지 확인 · 웹캠 미확인",
    "Official website checked · Webcam unverified"
  ],
  [
    "공식 스키장 안내 확인 · 웹캠 미확인",
    "Official resort information checked · Webcam unverified"
  ],
  [
    "공식 웹캠 링크 및 운영 여부 확인 전",
    "Official webcam link and operating status pending verification"
  ],
  [
    "2016-17 시즌 이후 영업 종료",
    "Operations ended after the 2016–17 season"
  ],
  [
    "공식 홈페이지 및 웹캠",
    "Official website and webcam"
  ],
  [
    "현 명칭 Mt.T by Hoshino Resorts · 구 타니가와다케 텐진다이라",
    "Now named Mt.T by Hoshino Resorts · Formerly Tanigawadake Tenjindaira"
  ],
  [
    "2026/27 시즌 휴업 · 폐업 아님 · 공식 홈페이지 확인",
    "Suspended for 2026/27 · Official website checked"
  ],
  [
    "공식 옛 안내 사이트",
    "Former official information website"
  ],
  [
    "2024년 3월 10일 영업 종료",
    "Operations ended Mar 10, 2024"
  ],
  [
    "공식 홈페이지와 3분 간격 갱신 웹캠 페이지 확인",
    "Official website and camera page with 3-minute image updates checked"
  ],
  [
    "2024년 3월 영업 종료",
    "Operations ended in March 2024"
  ],
  [
    "폐장 후 공원 안내",
    "Park information following ski area closure"
  ],
  [
    "2004년 스키장 폐장 · 현 기스게다이라 공원",
    "Ski area closed in 2004 · Now Kisugedaira Park"
  ],
  [
    "공식 홈페이지 또는 공식 기관 안내 페이지 연결 · 웹캠 미확인",
    "Official resort or public agency page linked · Webcam unverified"
  ],
  [
    "폐장",
    "Closed"
  ],
  [
    "2020년 폐장 · 운영회사 파산",
    "Closed in 2020 · Operator bankruptcy"
  ],
  [
    "시시쿠 고원: 동절기 운영 중단, 일반 스키장 아님",
    "Shishiku Kogen: winter operations suspended"
  ],
  [
    "다테야마 산로쿠 라이초 밸리 구역, 단독 스키장 중복",
    "Part of Tateyama Sanroku's Raicho Valley · Duplicate resort entry"
  ],
  [
    "다테야마 산로쿠 고쿠라쿠자카 구역, 단독 스키장 중복",
    "Part of Tateyama Sanroku's Gokurakuzaka · Duplicate resort entry"
  ],
  [
    "실제 스키장 확인 불가: 공식 명칭·소재지·운영 정보 미확인 · 확인 전까지 기본 목록 제외",
    "Resort identity, location and operation unverified · Excluded from the default list"
  ],
  [
    "도가 스키장: 구 스노밸리 도가 폐장, 2026년 리프트 철거",
    "Toga: former Snow Valley Toga closed; lifts removed in 2026"
  ],
  [
    "히다 후나야마 아르코피아: 2023년 스키장 폐장",
    "Hida Funayama Arkopia: ski area closed in 2023"
  ],
  [
    "차오 온타케: 2018년 이후 영업 중단, 복귀 확인 안 됨",
    "Ciao Ontake: suspended since 2018; reopening unverified"
  ],
  [
    "쿠니미다케: 2019/20 시즌 후 폐장",
    "Kunimidake: closed after the 2019/20 season"
  ],
  [
    "이비 고원: 스키장 폐장",
    "Ibi Kogen: ski area closed"
  ],
  [
    "실제 스키장 확인 불가: 독립 스키장으로서 운영 정보 미확인 · 확인 전까지 기본 목록 제외",
    "Independent resort identity and operation unverified · Excluded from the default list"
  ],
  [
    "스키장 아님 · 후쿠이현 赤礁崎オートキャンプ場 · 기본 목록에서 제외",
    "Akagurisaki vehicle campsite, Fukui · Excluded from the resort list"
  ],
  [
    "지자체 공식 운영상태 안내",
    "Municipal operating status information"
  ],
  [
    "장기 휴업 · 고후정 공식 홈페이지에서 현재 운영 중단 확인",
    "Long-term suspension confirmed on Kofu Town's official website"
  ],
  [
    "공식 스키장 안내",
    "Official resort information"
  ],
  [
    "2026/27 시즌 2026-12-19 개장 예정 · 휴가촌 오쿠다이센 운영",
    "2026/27 opening scheduled Dec 19, 2026 · Operated by Kyukamura Oku-Daisen"
  ],
  [
    "2026/27 시즌권 판매 공지 확인",
    "2026/27 season pass announcement checked"
  ],
  [
    "공식 스키장 사이트 미확인",
    "Official resort website unverified"
  ],
  [
    "2021년부터 휴업 · 재개장 확인 안 됨 · 폐업 단정하지 않음",
    "Suspended since 2021 · Reopening unverified"
  ],
  [
    "독립 스키장 실체 및 공식 홈페이지 미확인 · 기본 목록에서 제외",
    "Independent resort identity and official website unverified · Excluded from the default list"
  ],
  [
    "시즌 종료 예정일 경과",
    "Scheduled season end date has passed"
  ],
  [
    " 스키장 슬로프 맵",
    " resort slope map"
  ],
  [
    "일월화수목금토",
    "SunMonTueWedThuFriSat"
  ],
  [
    "소운쿄 온천 거리 방향",
    "Toward Sounkyo Onsen town"
  ],
  [
    "쿠로다케 정상 방향",
    "Toward Mt. Kurodake"
  ],
  [
    "빈 MAP ",
    "Empty MAP"
  ],
  [
    " 탭을 삭제할까요?",
    " — delete this tab?"
  ],
  [
    "검색 결과 ",
    "Search results"
  ],
  [
    "해발",
    "Elevation"
  ],
  [
    "요청 고도",
    "Requested elevation"
  ],
  [
    "Open-Meteo · 일반/GFS 모델 · 향후 ",
    "Open-Meteo · Standard/GFS models · Next"
  ],
  [
    "일 예상 신설량 합계",
    "-day forecast snowfall total"
  ],
  [
    "Open-Meteo · 일반/GFS 모델 · 현재 지면 적설 깊이 모델값 · 현장 실측 아님",
    "Open-Meteo · Standard/GFS models · Modeled snow depth · Not measured on site"
  ],
  [
    "곳의 날씨를 업데이트했습니다.",
    "resorts updated."
  ],
  [
    "삿포로",
    "Sapporo"
  ],
  [
    "아사히카와",
    "Asahikawa"
  ],
  [
    "하코다테",
    "Hakodate"
  ],
  [
    "오비히로",
    "Obihiro"
  ],
  [
    "구시로",
    "Kushiro"
  ],
  [
    "왓카나이",
    "Wakkanai"
  ],
  [
    "아오모리",
    "Aomori"
  ],
  [
    "모리오카",
    "Morioka"
  ],
  [
    "센다이",
    "Sendai"
  ],
  [
    "도쿄",
    "Tokyo"
  ],
  [
    "도야마",
    "Toyama"
  ],
  [
    "나고야",
    "Nagoya"
  ],
  [
    "교토",
    "Kyoto"
  ],
  [
    "오사카",
    "Osaka"
  ],
  [
    "돗토리",
    "Tottori"
  ],
  [
    "히로시마",
    "Hiroshima"
  ],
  [
    "서울",
    "Seoul"
  ],
  [
    "춘천",
    "Chuncheon"
  ],
  [
    "강릉",
    "Gangneung"
  ],
  [
    "대전",
    "Daejeon"
  ],
  [
    "전주",
    "Jeonju"
  ],
  [
    "대구",
    "Daegu"
  ],
  [
    "부산",
    "Busan"
  ]
]) phrases.set(korean, english);
  phrases.set("Open-Meteo · 일반/GFS 모델","Open-Meteo · Standard/GFS models");
  for (const [ko, en] of [
    ["앗피고원 공식", "Appi Kogen official report"],
    ["Hakuba Valley 공식", "Hakuba Valley official report"],
    ["다이나랜드 공식", "Dynaland official report"],
    ["메이호 스키장 공식", "Meiho Ski Resort official report"],
    ["다카스 스노파크 공식", "Takasu Snow Park official report"],
    ["가타시나 고원 공식", "Katashina Kogen official report"],
    ["가와바 스키장 공식", "Kawaba Ski Resort official report"],
    ["구사쓰 온천 스키장 공식", "Kusatsu Onsen Ski Resort official report"],
    ["마루누마 고원 공식", "Marunuma Kogen official report"],
    ["미나카미 호다이기 공식", "Minakami Hodaigi official report"],
    ["오제 이와쿠라 공식", "Oze Iwakura official report"],
    ["탄바라 스키파크 공식", "Tambara Ski Park official report"],
    ["핫코다 로프웨이 공식", "Hakkoda Ropeway official report"],
    ["니세코 그랑 히라후 공식", "Niseko Grand Hirafu official report"],
    ["이나와시로 스키장 공식", "Inawashiro Ski Resort official report"],
    ["카무이 스키링크스 공식", "Kamui Ski Links official report"],
    ["그란스노 오쿠이부키 공식", "Gransnow Okuibuki official report"],
    ["키로로 공식", "Kiroro official report"],
    ["삿포로 국제 스키장 공식", "Sapporo Kokusai official report"],
    ["후지미 파노라마 공식", "Fujimi Panorama official report"],
    ["마다라오 공식", "Madarao official report"],
    ["류오 스키 파크 공식", "Ryuoo Ski Park official report"],
    ["시가고원 공식", "Shiga Kogen official report"],
    ["스가다이라 고원 공식", "Sugadaira Kogen official report"],
    ["탄그램 스키서커스 공식", "Tangram Ski Circus official report"],
    ["이시우치 마루야마 스키장 공식", "Ishiuchi Maruyama official report"],
    ["유자와 고원 스키장 공식", "Yuzawa Kogen official report"],
    ["루스츠 리조트 공식", "Rusutsu Resort official report"],
    ["호시노 리조트 토마무 공식", "Hoshino Resorts Tomamu official report"],
    ["자오온천 스키장 공식", "Zao Onsen Ski Resort official report"],
    ["약한 비", "Light rain"],
    ["지금", "Now"],
    ["⚠ 즐겨찾기 저장 실패 · 브라우저 저장소 확인", "⚠ Could not save favorites. Check browser storage."],
    ["시간별보기", "Hourly"],
    ["강설량순 보기", "Sort by snowfall"],
    ["날짜순 보기", "Sort by date"],
    ["현재 상황 · 공식 관측", "Current conditions · Official observations"],
    ["인근 관측소 실측 · 슬로프 실측 아님", "Measured at a nearby station, off the slopes"],
    ["관측값을 불러오는 중…", "Loading observations…"],
    ["스키장 공식 날씨", "Resort weather report"],
    ["스키장 홈페이지 표시값", "As reported on the resort website"],
    ["스키장 슬로프 맵", "Resort trail map"],
    ["스키장 날씨를 확인하고 있어요.", "Checking resort weather…"],
    ["일부 스키장의 최신 날씨를 확인할 수 없어요.", "Recent weather is unavailable for some resorts."],
    ["시야", "Visibility"],
    ["합계", "Total"],
    ["SNOW EYE 자체 예보", "SNOW EYE forecast"],
    ["비교 고도 950·1,313·1,676m · 공식 최저 고도는 750m", "Forecast elevations: 950, 1,313 and 1,676 m · Official base: 750 m"],
    ["공식 고도", "Official elevations"],
    ["추정 고도", "Estimated elevations"],
    ["(리프트 위치·지형 자료로 추정 · 공식 확인 전)", "(estimated from lift locations and terrain; awaiting official confirmation)"],
    ["18–다음날 06시", "18:00–06:00 the next day"],
    ["18–24시", "18:00–24:00"],
    ["00–06시", "00:00–06:00"],
    ["새벽", "Early morning"],
    ["진눈깨비", "Sleet"],
    ["16일 예보로 돌아가기", "Back to the 16-day forecast"],
    ["맑음/흐림만", "sky (clear/cloudy) only from"],
    ["시간별 보기", "Hourly"],
    ["SNOW EYE 자체 예보", "SNOW EYE forecast"],
    ["Open-Meteo 예보", "Open-Meteo forecast"],
    ["예보 불러오는 중…", "Loading the forecast…"],
    ["시간대별 강설량", "Hourly snowfall"],
    ["SNOW EYE 자체 예보 · 왼쪽 날짜를 누르면 바뀌어요", "SNOW EYE forecast · tap a day on the left"],
    ["◀ 전날", "◀ Prev"],
    ["다음날 ▶", "Next ▶"],
    ["전날", "Prev"],
    ["다음날", "Next"],
    ["· 오늘", "· Today"],
    ["시간별 창으로 크게 보기", "Open the large hourly view"],
    ["시간별 예보를 불러오는 중…", "Loading the hourly forecast…"],
    ["이 날짜는 SNOW EYE 시간별 예보가 없어요.", "No SNOW EYE hourly forecast for this day."],
    ["눈 cm", "Snow cm"],
    ["비 mm", "Rain mm"],
    ["바람 m/s", "Wind m/s"],
    ["바람", "Wind"],
    ["진눈깨비 (mm, 비·눈 섞임)", "Sleet (mm, rain and snow mixed)"],
    ["진눈깨비 (비·눈 섞임)", "Sleet (rain and snow mixed)"],
    ["06–12시", "06:00–12:00"],
    ["12–18시", "12:00–18:00"],
    ["오전·오후·야간 보기", "View morning, afternoon and night"],
    ["오전", "Morning"],
    ["오후", "Afternoon"],
    ["야간", "Night"],
    ["고도별 예상 적설량을 불러오는 중…", "Loading snowfall forecasts by elevation…"],
    ["지난 날", "Past"],
    ["이미 지난 날 · 모델 재분석 값(실측 아님)", "Past date · Model reanalysis, not a station measurement"],
    ["높음", "High"],
    ["보통", "Moderate"],
    ["낮음", "Low"],
    ["0~2일 뒤: 5cm 이상 예보 10번 중 8번 적중", "Days 0–2: about 8 in 10 forecasts of at least 5 cm were correct"],
    ["3~7일 뒤: 눈 오는 흐름은 맞지만 5cm 이상 예보의 3~5할은 빗나감", "Days 3–7: the snowfall trend is useful, but 30–50% of forecasts of at least 5 cm missed the mark"],
    ["8일 이후: 실측 검증 전 · 큰 흐름만 참고", "Day 8 onward: use for general trends only. Accuracy has yet to be checked against observations."],
    ["예보 서버 연결 실패 · 자동으로 다시 시도하고 있어요.", "Could not reach the forecast server. Retrying automatically…"],
    ["백업 예보(MET Norway · 약 9일) · 적설은 기온·습도로 계산", "Backup forecast from MET Norway (about 9 days) · Snowfall estimated from temperature and humidity"],
    ["자동 모델 선택", "Automatic model selection"],
    ["SNOW EYE 서버 공유", "Shared by SNOW EYE"],
    ["· 조회", "· Retrieved"],
    ["새 예보 확인 중…", "Checking for a new forecast…"],
    ["최신 예보 연결 실패 · 마지막으로 받은 자료를 보여드려요 · 자동 재시도 중", "Could not refresh. Showing the last forecast while retrying."],
    ["강수량은 세 고도 공통 예보(같은 모델 격자)", "All three elevations share precipitation from the same model grid cell"],
    ["Open-Meteo 적설값이 세 고도에서 같아요 → 고도 차이는 「SNOW EYE 계산」에서 확인", "Open-Meteo gives the same snowfall at all three elevations. Select SNOW EYE estimate to compare elevations."],
    ["예보 신뢰도", "Forecast confidence"],
    ["신뢰도", "Confidence"],
    ["받은 예보가 이 날짜까지 닿지 않아요", "The available forecast ends before this date"],
    ["예보 없음", "No forecast"],
    ["적설 계산 기준", "Snowfall estimate source"],
    ["SNOW EYE 계산", "SNOW EYE estimate"],
    ["Open-Meteo 원값", "Open-Meteo raw"],
    ["고도별 신설량 · 지난 3일 + 16일", "Snowfall by elevation · Past 3 days + 16-day outlook"],
    ["지난 3일(재분석)", "Past 3 days (reanalysis)"],
    ["신뢰도 높음 0~2일", "High confidence: days 0–2"],
    ["보통 3~7일", "Moderate: days 3–7"],
    ["낮음 8일~", "Low: day 8 onward"],
    ["눈 (cm, 06시~다음날 06시)", "Snow (cm, 06:00 to 06:00 next day)"],
    ["눈 (cm, 0시~24시)", "Snow (cm, 00:00–24:00)"],
    ["비 (mm)", "Rain (mm)"],
    ["일부 시간 자료만 있음", "Partial hourly coverage"],
    ["Open-Meteo 원값 눈", "Open-Meteo snowfall"],
    ["SNOW EYE 계산 눈", "SNOW EYE snowfall"],
    ["(2025-26 시즌 기상청 관측 7곳으로 채점)", "(assessed against seven JMA stations in 2025–26)"],
    ["시간대", "Period"],
    ["어는 고도", "Freezing level"],
    ["스키장 공식 적설·슬로프 현황 ↗", "Resort snow report and trail status ↗"],
    ["현재 적설", "Current snow depth"],
    ["24시간 강설", "24-hour snowfall"],
    ["12시간 강설", "12-hour snowfall"],
    ["1시간 강설", "1-hour snowfall"],
    ["관측 시각", "Observed"],
    ["3시간 넘게 갱신되지 않은 관측값이에요.", "This observation is over three hours old."],
    ["인근 관측소 값이라 슬로프 적설과 다를 수 있어요. 관측소가 스키장보다 낮으면 적게 나와요.", "Snow depth at a nearby station can differ from the slopes. A lower station may report less snow."],
    ["기상청 아메다스", "JMA AMeDAS"],
    ["한국 스키장은 대부분 인공설로 운영해서, 기상청 자연 적설과 슬로프 상황이 크게 달라요. 오늘 적설과 운영 슬로프는 스키장 공지가 가장 정확해요.", "Most Korean resorts use machine-made snow. Check the resort report for snow on the slopes and open trails. KMA stations measure natural snow."],
    ["적설 없음", "No snow cover"],
    ["인근 자연 적설", "Natural snow depth nearby"],
    ["오늘 내린 눈", "Snowfall today"],
    ["3시간 신적설", "3-hour snowfall"],
    ["출처: 기상청 API허브 (종관기상관측 ASOS)", "Source: KMA API Hub (ASOS surface observations)"],
    ["출처: 기상청", "Source: Korea Meteorological Administration"],
    ["현재 상황 · 일본 기상청 관측", "Current conditions · JMA observations"],
    ["인근 아메다스 관측소 · 슬로프 실측 아님", "Nearby AMeDAS station · Measured off the slopes"],
    ["현재 상황 · 기상청 관측 · 스키장 공지", "Current conditions · KMA observations and resort reports"],
    ["인근 관측소 자연 적설 · 슬로프 실측 아님", "Natural snow at a nearby station · Measured off the slopes"],
    ["기상청 관측값은 아직 준비 중이에요.", "Station observations are not yet available."],
    ["관측값을 불러오지 못했어요.", "Could not load observations."],
    ["내일 기온", "Tomorrow’s temperature"],
    ["오늘 기온", "Today’s temperature"],
    ["최근 갱신에 실패해 이전 값을 보여 주고 있어요.", "The latest update failed. Showing the previous report."],
    ["공식 홈페이지 기준", "official website"],
    ["정상 기온", "Summit temperature"],
    ["하단 기온", "Base temperature"],
    ["하단 적설", "Base snow depth"],
    ["정상 적설", "Summit snow depth"],
    ["적설", "Snow depth"],
    ["JST 게시", "JST (posted)"],
    ["스키장이 하루 넘게 갱신하지 않은 값이에요.", "The resort last updated this report over a day ago."],
    ["스키장 공식", "Official resort report"],
    ["공식 날씨 페이지", "Official weather page"],
    ["업데이트 더 보기", "More updates"],
    ["다시 시도", "Retry"],
    ["업데이트 확인일", "Update checked"],
    ["대관령", "Daegwallyeong"],
    ["양산시", "Yangsan"],
    ["춘천", "Chuncheon"],
    ["태백", "Taebaek"],
    ["이천", "Icheon"],
    ["거창", "Geochang"],
    ["원주", "Wonju"],
    ["홍천", "Hongcheon"],
    ["모나 용평", "Mona Yongpyong"],
    ["오투리조트", "O2 Resort"],
    ["무주 덕유산", "Muju Deogyusan"],
    ["흐림 가끔 눈", "Cloudy with occasional snow"],
    ["잔잔함", "Calm"],
    ["(산정역)", "(summit station)"],
    ["(기온은 사이트가 받아 쓰는 외부 값)", "(temperature from the resort’s external provider)"],
    ["(게시 예보값)", "(published forecast)"],
    ["(신설=전날 밤부터)", "(snowfall since last night)"],
    ["(산정 부근)", "(near the summit)"],
    ["(이이야마시 마다라오 관측소)", "(Iiyama City’s Madarao station)"],
    ["(웨스트 산)", "(West Mountain)"],
    ["예상 신설량 = 그 시간대에 새로 내릴 눈 (쌓인 적설 깊이 아님). SNOW EYE 계산은 습구온도와 어는 고도로 눈·비를 나누고 기온별 눈/물 비율(1:10~1:15)을 적용한 값이에요. 2025-26 시즌 기상청 관측소 7곳(해발 176~1,253m)의 실제 강설량으로 채점했어요: 실제 대비 78~87%, Open-Meteo 원값은 35~41%. 1,300m 이상 상단과 8일 이후 예보는 아직 실측 검증 전이에요. 어는 고도는 그 시간대 최저값이에요.", "New snowfall is the amount expected during each period. SNOW EYE uses wet-bulb temperature and freezing level to distinguish rain from snow and applies temperature-dependent snow-to-water ratios of 10:1 to 15:1. Across seven JMA stations (176–1,253 m) in 2025–26, the estimate was 78–87% of observed snowfall, compared with 35–41% for raw Open-Meteo. Forecasts at or above 1,300 m and from day 8 onward have yet to be verified. Freezing level is the lowest value in the period."]
  ]) phrases.set(ko, en);
  const actionLabels = new Map([
    ['제공', 'Provider'], ['확인 중', 'Checking'],
    ['오늘', 'Today'],
    ['웹캠', 'Webcam'],
    ['홈페이지', 'Website'],
    ['슬로프', 'Slope']
  ]);
  const rules = [
    [/^스키장 (\d+)km 안에 기상청 적설 관측소가 없어요(?: \(가장 가까운 곳 ([\d.]+)km\))?\.$/, (_, limit, nearest) => 'No JMA snow station within ' + limit + ' km of this resort.' + (nearest ? ' Nearest station: ' + nearest + ' km.' : '')],
    [/스키장에서 ([\d.]+)km/g, '$1 km from the resort'],
    [/(\d+[./]\d+(?: \d+:\d+)?) 기준/g, 'As of $1'],
    [/(\d) 확인$/, '$1 (checked)'],
    [/^(.+ 공식(?: \(.*\))?) 기준$/, 'Source: $1'],
    [/개장 (?=\d+\/)/g, 'Opened '],
    [/([0-9:]+) 눈 (?=[\d.])/g, '$1 snow '],
    [/(·|[0-9:]+) 비 (?=[\d.])/g, '$1 rain '],
    [/([동서남북]{1,3})풍(?= |$)/g, (_, direction) => [...direction].map(d => ({동:'E',서:'W',남:'S',북:'N'})[d]).join('') + ' wind'],

    [/(\d+\/\d+) (\d+)시 발표/g, 'Issued $1 at $2:00 JST'],
    [/(\d+)시(?= |$)/g, '$1:00'],
    [/오늘부터 (\d+)일 · 예상 강설량 \(cm\)/g, 'Next $1 days · forecast snowfall (cm)'],
    [/^검색 결과 (\d+)곳$/, 'Search results: $1'],
    [/ · 현재 (?=-?\d)/g, ' · Current '],
    [/^눈(?= ·)/g, 'Snow'],
    [/^비(?= ·)/g, 'Rain'],
    [/빈 MAP (\d+) 탭을 삭제할까요\?/g, 'Delete empty MAP $1?'],
    [/^1곳의 날씨를 업데이트했습니다\.$/, 'Updated weather for 1 resort.'],
    [/(\d+)곳의 날씨를 업데이트했습니다\./g, 'Updated weather for $1 resorts.'],
    [/향후 (\d+)일 예상 신설량 합계/g, 'New snowfall over the next $1 days'],
    [/향후 (\d+)일 예상 강설:/g, '$1-day snowfall forecast:'],
    [/향후 (\d+)일/g, 'Next $1 days:'],
    [/총 (\d+)일 예보/g, '$1-day forecast'],
    [/(\d+)일 예보/g, '$1-day forecast'],
    [/(\d+)일간 예상 신설량을 기준으로 정렬했어요\./g, 'Sorted by forecast snowfall over $1 days.'],
    [/(\d+)곳 강설량 확보 · 실패한 곳만 자동 재시도/g, 'Snowfall loaded for $1 resorts · failed requests will retry'],
    [/요청 고도 (\d+)m/g, 'Requested elevation $1 m'],
    [/해발 (\d+)m/g, 'Elevation $1 m'],
    [/^(3|7)일$/g, '$1 days']
  ];
  const originals = new WeakMap();
  const attributes = ['aria-label', 'title', 'alt', 'placeholder'];
  let phrasePattern;
  function translate(value) {
    if (language !== 'en' || !/[가-힣]/.test(value)) return value;
    if (actionLabels.has(value.trim())) return value.replace(value.trim(), actionLabels.get(value.trim()));
    if (phrases.has(value.trim())) return value.replace(value.trim(), phrases.get(value.trim()));
    for (const [pattern, replacement] of rules) value = value.replace(pattern, replacement);
    return value.replace(phrasePattern, phrase => phrases.get(phrase));
  }
  function update(node, property, value, write) {
    let record = originals.get(node);
    const previous = record?.[property];
    const source = previous?.translated === value ? previous.source : value;
    const translated = translate(source);
    if (source === translated) {
      if (record) delete record[property];
    } else {
      if (!record) originals.set(node, record = {});
      record[property] = { source, translated };
    }
    if (translated !== value) write(translated);
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.parentElement?.closest('script,style,[data-language-switch]')) return;
      update(node, 'text', node.data, value => { node.data = value; });
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.matches('script,style,[data-language-switch]')) return;
      for (const attribute of attributes) {
        if (node.hasAttribute(attribute)) update(node, attribute, node.getAttribute(attribute), value => node.setAttribute(attribute, value));
      }
    }
  }
  function visitTree(root) {
    visit(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) visit(walker.currentNode);
  }
  function start(resorts, names, regions, onChange) {
    for (const resort of resorts) {
      if (names[resort.id]) phrases.set(resort.name, names[resort.id]);
    }
    for (const [region, english] of Object.entries(regions)) {
      if (region !== 'all') phrases.set(region, english);
    }
    phrasePattern = new RegExp([...phrases.keys()].filter(phrase => phrase.length > 1).sort((a,b) => b.length-a.length)
      .map(phrase => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    const buttons = [...document.querySelectorAll('[data-language]')];
    function apply() {
      document.documentElement.lang = language;
      for (const button of buttons) {
        button.setAttribute('aria-pressed', String(button.dataset.language === language));
        if (button.dataset.language === 'ko') {
          button.textContent = language === 'en' ? 'KO' : '한국어';
          button.setAttribute('aria-label', language === 'en' ? 'Korean' : '한국어');
        }
      }
      visitTree(document.body);
    }
    apply();
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'childList') {
          for (const node of record.addedNodes) visitTree(node);
        } else {
          visit(record.target);
        }
      }
    }).observe(document.body, {subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:attributes});
    for (const button of buttons) button.onclick = () => {
      if (language === button.dataset.language) return;
      language = button.dataset.language;
      try { localStorage.setItem(key, language); } catch {}
      apply();
      onChange();
    };
  }
  return { start, translate, translateTree: visitTree, isEnglish: () => language === 'en' };
})();
