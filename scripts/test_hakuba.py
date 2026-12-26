import unittest
from jp_resort_weather import hakuba_detail, check_hakuba_snow

class Hakuba(unittest.TestCase):
    def test_missing_and_zero(self):
        for raw, expected in [("", None), ("-", None), ("-1", None), ("0", 0), ("12", 12)]:
            page = f'''WEATHER&SNOW REPORT<p class="detail_date">2020/12/27 06:08 現在</p>
            <table><tr><th>今日の降雪</th><th>累計降雪量</th></tr>
            <tr><th>山頂</th><td>雪</td><td>-9</td><td></td><td>{raw}</td><td>35</td></tr></table>'''
            row = hakuba_detail(page, "test")
            self.assertEqual(row["snowfall_reported_cm"], expected)
            self.assertIsNone(row["snow_depth_cm"])
            self.assertEqual(row["temperature_c"], -9)
    def test_repeated_hours_and_new_snow(self):
        old = dict(reported_at="2020-12-26 23:09", measure_point="A", season_total_cm=35, snowfall_reported_cm=35)
        for hour, raw, total, expected in [(5,35,35,None),(6,35,35,None),(7,8,35,None),(8,0,35,0),(9,8,43,8)]:
            row = dict(reported_at=f"2020-12-27 {hour:02}:09", measure_point="A", season_total_cm=total, snowfall_reported_cm=raw)
            check_hakuba_snow(row, old)
            self.assertEqual(row["snowfall_today_cm"], expected)
            self.assertEqual(row["snowfall_reported_cm"], raw)
            old = row

if __name__ == "__main__":
    unittest.main()
