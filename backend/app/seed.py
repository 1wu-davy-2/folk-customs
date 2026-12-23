from __future__ import annotations

import random
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .constants import AVATAR_COLORS
from .models import Comment, Follow, Post, PostBookmark, PostLike, User, utcnow
from .security import hash_password

SEED_PASSWORD = "demo1234"
RNG_SEED = 20261223


USERS = [
    ("瓜田守夜人", "demo@guatian.local", "#E4573C", "住在瓜田里的夜班编辑，专挑保熟的讲。"),
    ("桃子汽水", "taozi@guatian.local", "#C15E70", "情感区常驻，汽水续命中。"),
    ("工位摸鱼王", "moyu@guatian.local", "#1F6D52", "带薪摸鱼，带瓜上班。"),
    ("楼下便利店", "bianli@guatian.local", "#C58B22", "小卖部视角，观察全小区。"),
    ("不吃香菜", "xiangcai@guatian.local", "#67558F", "八卦可以吃，香菜不行。"),
    ("晚八点树洞", "shudong@guatian.local", "#2F64A8", "每晚八点，讲一个不敢实名的小故事。"),
    ("热心市民陈姨", "chenyi@guatian.local", "#C15E70", "小区消息灵通人士，遛弯顺便吃瓜。"),
    ("加糖不加冰", "jiabing@guatian.local", "#7A6247", "奶茶三分糖，瓜要十分熟。"),
    ("前排小板凳", "seed01@guatian.local", "#E4573C", "永远坐在吃瓜第一排。"),
    ("瓜子嗑不停", "seed02@guatian.local", "#1F6D52", "嗑瓜子是正经事。"),
    ("路过的猹", "seed03@guatian.local", "#C58B22", "路过，顺便听两耳朵。"),
    ("人间观察员", "seed04@guatian.local", "#67558F", "只记录，不站队。"),
    ("奶茶三分糖", "seed05@guatian.local", "#2F64A8", "甜度可以低，瓜度不能低。"),
    ("今天不加班", "seed06@guatian.local", "#7A6247", "下班之后才有生活。"),
    ("橘子汽水", "seed07@guatian.local", "#C15E70", "气泡味的人类。"),
    ("晚风拾信人", "seed08@guatian.local", "#3F3A4C", "喜欢听故事，也喜欢传好消息。"),
    ("周末睡到饱", "seed09@guatian.local", "#1F6D52", "周末勿扰，除非有大瓜。"),
    ("薯片半包", "seed10@guatian.local", "#C58B22", "吃瓜必备配料。"),
    ("云朵收集者", "seed11@guatian.local", "#2F64A8", "抬头看天，低头吃瓜。"),
    ("楼下有猫", "seed12@guatian.local", "#67558F", "猫在楼下，瓜在楼上。"),
    ("星星点灯", "seed13@guatian.local", "#E4573C", "夜猫子一枚。"),
    ("不熬夜选手", "seed14@guatian.local", "#7A6247", "看完这条就睡。"),
    ("匿名瓜友", "seed15@guatian.local", "#3F3A4C", "名字不重要，瓜重要。"),
    ("半糖去冰", "seed16@guatian.local", "#C15E70", "刚刚好的温度。"),
]


POSTS = [
    {
        "author": "瓜田守夜人",
        "category": "drama",
        "age_hours": 5.2,
        "views": 4280,
        "tags": ["合租奇遇", "深夜治愈", "反转"],
        "title": "合租室友每晚对着空气说晚安，直到我在她衣柜里发现一张旧车票",
        "content": """搬进这套两居室的第一个星期，我就发现室友小满有个怪习惯：每晚十点整，她都会对着衣柜方向轻轻说一句“晚安，明天见”。

一开始我以为她在打视频，后来发现她手机明明扣在桌上。我和另一个室友甚至偷偷查过“房间里要不要请人看看”，直到上周她出差，我帮她收阳台衣服，衣柜门被风吹开——里面没有别人，只有一张泛黄的旧车票，和一张话剧试镜通知单。

车票是十二年前从县城到市里的，背面写着：“外婆第一次带我看话剧。”原来小满每晚是在对着外婆的照片练独白，下周她要试镜一个关于告别的角色。

她回来后，我们谁也没拆穿，只是那晚十点，我和另一个室友也站在客厅，跟着说了一句：“晚安，明天见。”她愣了两秒，笑着红了眼睛。""",
    },
    {
        "author": "工位摸鱼王",
        "category": "work",
        "age_hours": 2.1,
        "views": 2360,
        "tags": ["职场观察", "奶茶", "反转"],
        "title": "新来的总监每天准点给全组点奶茶，三个月后我们才知道他图什么",
        "content": """我们部门新来的总监有个雷打不动的习惯：每天下午三点，准时给全组点奶茶，还拿个小本本认真记每个人的甜度、冰量和忌口。

大家一开始以为这是职场收买人心，直到三个月后的季度会上，他打开PPT，第一页写着《园区周边奶茶店出餐稳定性及口味盲测报告》。

原来公司准备在楼下开一家员工咖啡角，他自告奋勇来做前期调研，我们整个组就是他的免费盲测员。更离谱的是，报告最后一页写着：“经 47 次测试，芋泥波波出餐最慢，建议拉黑。”

第二天，行政真的在楼下贴了招商公告。只有我们组知道，过去三个月的每一杯奶茶，其实都算工伤。""",
    },
    {
        "author": "不吃香菜",
        "category": "campus",
        "age_hours": 7.0,
        "views": 1890,
        "tags": ["校园故事", "考研", "豆浆"],
        "title": "图书馆四楼靠窗座位常年放着一杯没喝的豆浆，原来是两个人的暗号",
        "content": """图书馆四楼靠窗那个位置，总有一杯没开封的豆浆。管理员收过两次，第二天又会准时出现，大家都猜是哪个考研人用来占座的。

直到上周我起得早，看到隔壁班的林予把豆浆放下，又在杯身上贴了张便签：“今天也要上岸。”十分钟后，一个男生坐下来，先把豆浆挪到一边，再把一张写着“收到，晚上一起背单词”的便签压到书里。

后来才知道，两人轮流早起占座，谁先到谁买豆浆，便签就是他们交接班的暗号。前阵子成绩出来，两人一个去了南京，一个去了上海，高铁只要一个多小时。

上周那个座位终于空了，桌上留了一叠便签和一张纸条：“豆浆留给下一个早起的人，祝你也上岸。”""",
    },
    {
        "author": "热心市民陈姨",
        "category": "neighbor",
        "age_hours": 9.4,
        "views": 3420,
        "tags": ["邻里日常", "热心阿姨", "流浪猫"],
        "title": "楼下阿姨每天拎两只垃圾袋出门，跟了三天后我发现了小区的秘密",
        "content": """我住的小区没有物业保洁上门，但楼道一直干净得奇怪。直到我注意到，对门王阿姨每天早上出门遛弯，手里总是拎两只垃圾袋。

一开始还以为她家人口多，后来发现她每次都先敲三下302的门，把其中一袋带走，再顺手把楼道里的纸箱压扁塞进另一袋。我以为是什么神秘副业，跟着看了三天，终于忍不住问了一句。

王阿姨说，302住着两位八十多岁的老人，腿脚不好，她顺手带了五年垃圾；另一袋是可回收物，攒下来的钱用来给小区里的流浪猫买粮和做绝育。“反正都要下楼，一只手拎一袋，不费事。”

第二天，我们楼栋群里多了一张值班表，现在连最宅的年轻人都开始抢着倒垃圾。王阿姨在群里发了一句：“别抢，我拎习惯了。”""",
    },
    {
        "author": "晚八点树洞",
        "category": "circle",
        "age_hours": 13.0,
        "views": 2750,
        "tags": ["剧组路透", "反差萌", "片场日常"],
        "title": "短剧剧组在我们公司楼下连拍五天，男主镜头外居然是这个画风",
        "content": """我们公司楼下那个小广场，上周突然被古装短剧剧组占了，每天午休都围满人。男主镜头里是那种一出场就自带BGM的霸总，穿西装不系扣，台词永远不超过八个字。

结果我连续蹲了五天，发现他收工后第一件事是蹲在台阶上背台词，声音小得像蚊子；道具箱太重，他默默过去搬；群演阿姨问路，他给人带到地铁口，回来差点错过下一场。

最搞笑的是，有粉丝认出他喊“霸总”，他礼貌点头，然后躲到树后面吃盒饭，青菜还把香菜一根根挑出来。

剧组临走那天，保安大叔说：“这小伙子戏里戏外反差是挺大，就是看着不太像坏人。”我们全公司一致认为：这波路透，塌的是霸总人设，立的是挑食人设。""",
    },
    {
        "author": "晚八点树洞",
        "category": "midnight",
        "age_hours": 4.5,
        "views": 1480,
        "tags": ["深夜聊天", "前同事", "副业"],
        "title": "凌晨两点收到前同事的“在吗”，我回了一句，她打了三页字",
        "content": """凌晨两点，前同事阿琳突然给我发了句“在吗”。按照成年人的社交礼仪，这个时间点要么是借钱，要么是辞职，我谨慎地回了个问号。

下一秒，三页长文弹了过来。原来她忍了半年的前公司，最近又给她塞了三个人的活，她本想问我要不要内推，写着写着变成了求职复盘，最后列了一张“离职倒计时表”。

我们聊到天亮，她忽然说：“要不我们周末去市集摆摊吧，我烤饼干你写招牌。”我以为她只是随口一说，结果第二天中午，她真的把配方和摊位申请链接发来了。

现在我们的副业准备到第三周，饼干还没卖出去一盒，但她说，每天下班有事可盼，比喝三杯咖啡都管用。""",
    },
    {
        "author": "桃子汽水",
        "category": "drama",
        "age_hours": 8.5,
        "views": 2110,
        "tags": ["相亲奇遇", "Excel", "饭搭子"],
        "title": "相亲对象带了他妈妈和一本Excel来，我以为要被评估，结果……",
        "content": """上个月被家里安排相亲，对方说“比较重视这次见面”，我化了两小时妆，到餐厅发现他不仅带了他妈妈，还带了一台笔记本电脑。

我坐下那一刻脑子里已经演完八十集婆媳大战，心想这阵仗大概是要现场审核我的户口本。结果他打开Excel，标题是《附近三公里餐厅性价比测评》，里面列了人均、招牌菜、排队时长和优惠券有效期。

他说：“我妈怕我们踩雷，提前做了三天攻略。今天的店排第一，第二备选在隔壁。”阿姨还补充：“姑娘你别紧张，他连点菜都不会，主要是我来把关。”

那顿饭吃了三个小时，菜确实好吃，但我们最后没成恋人，成了固定饭搭子。毕竟能遇到一个全家都愿意陪你认真吃饭的人，也挺难得的。""",
    },
    {
        "author": "工位摸鱼王",
        "category": "work",
        "age_hours": 16.0,
        "views": 1730,
        "tags": ["会议室", "老板日常", "白板笔"],
        "title": "会议室总有人偷偷把白板笔换成黑色，行政查了监控后沉默了",
        "content": """我们公司会议室有个悬案：不管你放多少支彩色白板笔，开会前总会齐刷刷变成黑色。一开始怀疑是有人抢笔，后来行政专门装了支监控，准备抓“白板笔大盗”。

结果监控里出现的是老板本人。他每天提前十分钟进会议室，把红蓝绿全换成黑色，动作熟练得像流水线。行政拿监控去问，老板一脸无辜：“彩色的写出来投影仪看不清，而且我总找不到有笔帽的那支。”

行政当场沉默，第二天给会议室换了带笔绳的白板笔，还配了一张《颜色使用规范》。现在老板每次开完会都会把黑笔摆回最中间，像完成某种仪式。""",
    },
    {
        "author": "加糖不加冰",
        "category": "campus",
        "age_hours": 20.0,
        "views": 1560,
        "tags": ["校园小事", "流浪猫", "毕业季"],
        "title": "宿舍楼下那辆没锁的自行车，车筐里常年放着两袋猫粮",
        "content": """我们宿舍楼下停着一辆老式二八自行车，没有锁，车筐里常年放着两袋猫粮。新生群里传言很多，有人说是学长留下的“共享单车”，也有人说车主其实早就毕业了。

上周下大雨，我看见一个大爷把车推到屋檐下，仔细擦干车筐，再往里添了一把猫粮。他说这车是他女儿的，女儿毕业后去了外地，走之前把车留在学校给学弟学妹用，顺便带着大家喂楼下的橘猫。

“车不值钱，锁了反而没人骑。”大爷说完还拍了拍车座，“她每次回来都要先来看猫。”

后来有人车筐里自发放了纸碗，有人加了雨棚，还有个学弟给车换了个新铃铛。现在这辆车成了我们宿舍楼最忙的公共设施，橘猫也胖得不像话。""",
    },
    {
        "author": "楼下便利店",
        "category": "neighbor",
        "age_hours": 10.5,
        "views": 2920,
        "tags": ["柯基", "小区文学", "邻里趣事"],
        "title": "小区电梯里贴了张“寻人启事”，找的不是人，是一只爱按电梯的柯基",
        "content": """我们小区电梯里上周贴了一张“寻人启事”，红纸黑字，特别正式。我凑近一看，找的不是人，是一只叫“电梯”的柯基，特征栏写着：“擅长用屁股撞楼层按钮，听到开门声就跑。”

贴启事的是六楼的大哥。原来他家柯基每天早上趁电梯开门，自己溜进去蹲在按钮旁边，谁进来它就热情地按一下，把去十楼的人送到二十楼。大家被折腾了半个月，终于有人拍下了它“作案”的监控视频。

最绝的是，柯基看到监控自己在电视上，还冲着屏幕叫了两声。现在业主群成立了“反电梯犬联盟”，每天安排一位楼层志愿者在早高峰护送它回家。

大哥为了赔罪，在电梯里贴了二维码，里面是柯基的工牌照片，配文：“以后我就是这栋楼的义务电梯员，请多关照。”""",
    },
    {
        "author": "不吃香菜",
        "category": "circle",
        "age_hours": 26.0,
        "views": 1340,
        "tags": ["公司团建", "社恐", "抽奖"],
        "title": "朋友公司团建抽奖，特等奖是“带薪休假一天”，中奖的人当场拒绝了",
        "content": """朋友在群里吐槽他们公司团建，抽奖环节特等奖写着“带薪休假一天”，大家都沸腾了。结果主持人念出中奖名单时，中奖的设计师小哥站起来摆了摆手：“这个奖我不要，留给下一位吧。”

全公司都惊了，老板脸色都变了一半。后来才知道，中奖的人必须上台表演一个节目，而这位小哥社恐，从小到大没在超过五个人面前说过话。

场面僵了半分钟，老板突然拍板：“那规则改一下，今天全组提前两小时下班，算特等奖。”全场欢呼，只有主持人还举着那张奖券站在台上。设计师小哥后来悄悄在群里说，他其实愿意表演，就是怕演砸了让大家扫兴。

最后他们组不仅提前下班，还多了一次下午茶。朋友说，这大概是他入职以来最成功的一次“拒奖”。""",
    },
    {
        "author": "晚八点树洞",
        "category": "midnight",
        "age_hours": 3.6,
        "views": 1180,
        "tags": ["二手平台", "高中同学", "重逢"],
        "title": "我在二手平台卖旧台灯，买家上门取货时认出了我贴在上面的字",
        "content": """家里闲置了一盏旧台灯，挂到二手平台，标价三十块。买家约了周末上门取货，我提前擦干净放在门口，灯罩内侧还留着高中时贴的便签——“物理卷子写完再睡”。

门铃响的时候，我愣住了。来取台灯的男生，是高中隔壁班那个总借我笔记的同学。我们当年一起在校刊写稿，后来分班就断了联系。

他拎起台灯看了半天，突然问：“你以前是不是写过一篇叫《晚自习后的月亮》的文章？”我说是啊。他笑了，说那篇稿子现在还在他网盘里，当年就是看完那篇文章才决定留在校刊的。

我们坐在楼下咖啡店聊了两个小时，台灯最后他多转了二十块，备注写着：“三十块买台灯，二十块买回一个高中同学。”""",
    },
    {
        "author": "桃子汽水",
        "category": "drama",
        "age_hours": 12.0,
        "views": 1980,
        "tags": ["断舍离", "清醒文学", "前任"],
        "title": "闺蜜说要断舍离，把前男友送的东西挂闲鱼，买家居然是他现女友",
        "content": """闺蜜分手后立志断舍离，把前男友送的台灯、音响和一本从没翻过的书全挂上了闲鱼，打包价188，文案写得像车祸现场清理。

结果下单的买家很爽快，还要求当面验货。见面那天，闺蜜发现买家是个笑起来有两个酒窝的姑娘，对方看了眼台灯，说：“这灯我认得，他送过我一模一样的。”

空气安静了五秒钟。闺蜜以为要吵起来，结果姑娘说：“正好，那个我也早想处理了。喝杯咖啡吗？”

两个人在咖啡店对了一下午前男友的“进货清单”，发现他送礼物永远只去同一家店。最后她们不仅成了朋友，还把那家店拉进了共同黑名单。闺蜜说，这大概是她断舍离最彻底的一次。""",
    },
    {
        "author": "瓜田守夜人",
        "category": "work",
        "age_hours": 30.0,
        "views": 1620,
        "tags": ["入职第一天", "毕设", "社死现场"],
        "title": "入职第一天，我发现带教导师的桌面摆着我大学时的毕设模型",
        "content": """入职第一天，我抱着电脑跟 HR 去工位，远远看见带教导师桌上摆着一个眼熟的建筑模型——那个歪歪扭扭的屋顶和蓝色塑料底座，怎么看都像我当年毕设做的“不完美美术馆”。

我试探着问：“老师，这个模型是……”他抬头看我：“你是林工吧？这个是我从学校二手市集淘的，摊主说是他室友不要的毕设，我看着有意思就留下了。”

我差点当场社死。他沉默三秒，忽然笑了：“等等，不会是你做的吧？屋顶那根露在外面的胶条挺有辨识度。”

结果一上午什么活都没干，他拉着我把模型从柜子里搬到窗边，非要给我讲他当年评图时怎么吐槽“胶条外露”。中午吃饭他说：“挺好，第一天就找到共同话题了。以后的模型，记得把胶条藏好。”""",
    },
]

# (author, minutes_after_post, content, reply_to_index_or_None)
SEED_COMMENTS: dict[int, list[tuple[str, int, str, int | None]]] = {
    0: [
        ("桃子汽水", 25, "看到最后一句直接破防，今晚十点我也要去说晚安。", None),
        ("不吃香菜", 35, "建议先看看衣柜里有没有车票，别一打开是年终奖。", 0),
        ("工位摸鱼王", 48, "这才是我们爱看的反转，比霸总短剧好看。", None),
        ("晚八点树洞", 70, "外婆一定听见了。", None),
        ("瓜子嗑不停", 96, "合租遇到这种室友，算是抽到隐藏款了。", None),
    ],
    1: [
        ("不吃香菜", 15, "所以那家芋泥波波到底多慢，我赶时间的时候避雷。", None),
        ("工位摸鱼王", 25, "报告据说写了整整两页，怨念很深。", 0),
        ("桃子汽水", 40, "入职三个月喝胖五斤也算工伤吗？", None),
        ("匿名瓜友", 64, "总监：我调研得很认真，你们喝得也很认真。", None),
    ],
    2: [
        ("加糖不加冰", 30, "豆浆便签这个也太青春了，我当年只会帮室友带早饭。", None),
        ("晚八点树洞", 65, "祝下一个坐在那里的人也上岸。", None),
        ("不吃香菜", 80, "也祝豆浆别过期。", 1),
        ("人间观察员", 110, "所以那个座位现在成打卡点了吗？", None),
    ],
    3: [
        ("楼下便利店", 35, "一只手拎一袋，这句话好轻，但坚持五年一点也不轻。", None),
        ("桃子汽水", 55, "我们楼什么时候也能有王阿姨。", None),
        ("热心市民陈姨", 90, "先从自己顺手带一袋开始，阿姨队欢迎你。", 1),
        ("晚八点树洞", 120, "流浪猫：谢谢王阿姨和突然勤快的年轻人。", None),
        ("云朵收集者", 160, "看哭了，这才是小区该有的样子。", None),
    ],
    4: [
        ("桃子汽水", 22, "霸总躲树后挑香菜，这个画面感绝了。", None),
        ("工位摸鱼王", 50, "所以我选择相信这是剧组放出来的洗白通稿，除非让我亲眼看看。", None),
        ("晚八点树洞", 70, "地址发我，午休我也去蹲。", 1),
        ("薯片半包", 95, "塌的是霸总人设，立的是挑食人设，笑死。", None),
    ],
    5: [
        ("不吃香菜", 18, "我也有过这种凌晨，差一点就去摆摊了，后来睡了一觉就好了。", None),
        ("晚八点树洞", 28, "哈哈哈哈真实。", 0),
        ("加糖不加冰", 40, "饼干卖不出去可以发我，我负责免费试吃。", 0),
        ("桃子汽水", 60, "有件下班后盼着的事，真的很重要。", None),
    ],
    6: [
        ("工位摸鱼王", 33, "Excel相亲，专业对口了属于是。", None),
        ("桃子汽水", 52, "成饭搭子才是最好的结局，至少不用过年走亲戚。", None),
        ("瓜田守夜人", 75, "话糙理不糙。", 1),
        ("周末睡到饱", 92, "求一份那个Excel模板，我最近也在选餐厅。", None),
    ],
    7: [
        ("不吃香菜", 20, "监控：我立大功，但没人关心我的感受。", None),
        ("工位摸鱼王", 44, "我们老板只会把黑笔换成没水的笔。", None),
        ("星星点灯", 66, "把黑笔摆回最中间，这个仪式感我懂。", None),
    ],
    8: [
        ("桃子汽水", 28, "车筐里的猫粮和雨棚，这是什么校园童话。", None),
        ("晚八点树洞", 61, "大爷擦干车筐那一下，好温柔。", None),
        ("加糖不加冰", 80, "橘猫：我只是来吃饭的，怎么成了团宠。", 1),
        ("半糖去冰", 100, "锁了反而没人骑，这句话有点哲学。", None),
    ],
    9: [
        ("楼下便利店", 25, "柯基：我这叫义务分流，缓解电梯拥堵。", None),
        ("热心市民陈姨", 45, "我们小区也有一只爱按电梯的泰迪，建议它们建个群。", None),
        ("桃子汽水", 62, "群名：早高峰调度中心。", 1),
        ("瓜田守夜人", 90, "工牌照片太可爱了，建议全国推广。", None),
        ("路过的猹", 118, "所以这只狗现在有编制了吗？", None),
    ],
    10: [
        ("工位摸鱼王", 30, "社恐人看懂了，让我上台不如让我加班。", None),
        ("不吃香菜", 55, "老板能当场改规则，其实还挺圈粉。", None),
        ("今天不加班", 80, "提前两小时下班，这比什么节目都好看。", None),
    ],
    11: [
        ("晚八点树洞", 20, "二十块买回一个高中同学，这个价格很公道。", None),
        ("加糖不加冰", 42, "所以物理卷子到底写完没有？", None),
        ("瓜田守夜人", 55, "后来借了同桌的答案（不是）。", 1),
        ("前排小板凳", 75, "校刊、台灯、旧便签，青春要素齐了。", None),
    ],
    12: [
        ("桃子汽水", 26, "两个清醒女孩的下午茶，比恋爱好看一百倍。", None),
        ("不吃香菜", 48, "前男友：我送的礼物怎么还联名了。", None),
        ("工位摸鱼王", 62, "笑死，进货清单。", 1),
        ("晚八点树洞", 85, "建议把这家店挂到瓜田避雷榜。", None),
    ],
    13: [
        ("工位摸鱼王", 35, "胶条外露才是毕设的灵魂，改了就假了。", None),
        ("桃子汽水", 58, "第一天就社死，但导师人还挺好。", None),
        ("不吃香菜", 70, "以后模型记得藏胶条，哈哈。", 1),
        ("晚风拾信人", 92, "这什么奇妙的缘分，小说都不敢这么写。", None),
    ],
}

DEMO_BOOKMARKS = {2, 6, 8, 11}


def seed_if_empty(db: Session) -> bool:
    if int(db.scalar(select(func.count()).select_from(User)) or 0) > 0:
        return False

    rng = random.Random(RNG_SEED)
    now = utcnow()
    shared_hash = hash_password(SEED_PASSWORD)

    users: dict[str, User] = {}
    for index, (username, email, color, bio) in enumerate(USERS):
        user = User(
            username=username,
            email=email,
            password_hash=shared_hash,
            avatar_color=color if color in AVATAR_COLORS else AVATAR_COLORS[index % len(AVATAR_COLORS)],
            bio=bio,
            created_at=now - timedelta(days=28 - index % 12, hours=index),
        )
        db.add(user)
        users[username] = user
    db.flush()

    all_users = list(users.values())
    demo = users["瓜田守夜人"]

    posts: list[Post] = []
    for idx, item in enumerate(POSTS):
        author = users[item["author"]]
        created_at = now - timedelta(hours=item["age_hours"])
        post = Post(
            user_id=author.id,
            title=item["title"],
            content=item["content"],
            category=item["category"],
            tags=item["tags"],
            view_count=item["views"],
            created_at=created_at,
            updated_at=created_at + timedelta(minutes=min(30, int(item["age_hours"] * 60 // 3))),
        )
        db.add(post)
        posts.append(post)
    db.flush()

    for idx, post in enumerate(posts):
        created_at = post.created_at
        author_id = post.user_id

        # likes: deterministic sample of other users
        candidates = [u for u in all_users if u.id != author_id]
        rng.shuffle(candidates)
        like_target = min(len(candidates), 6 + (idx * 5 + 3) % 14)
        liked_by = candidates[:like_target]
        if idx not in (0, 13) and demo.id not in {u.id for u in liked_by} and idx % 4 in (1, 2):
            liked_by.append(demo)
        if idx in (1, 2, 4, 5, 7, 9, 11):
            if all(u.id != demo.id for u in liked_by):
                liked_by.append(demo)
        for user in liked_by:
            db.add(
                PostLike(
                    post_id=post.id,
                    user_id=user.id,
                    created_at=created_at + timedelta(minutes=rng.randint(5, 180)),
                )
            )
        post.like_count = len(liked_by)

        # bookmarks
        bm_candidates = [u for u in all_users if u.id != author_id]
        rng.shuffle(bm_candidates)
        bm_users = bm_candidates[: 2 + (idx % 3)]
        if idx in DEMO_BOOKMARKS and all(u.id != demo.id for u in bm_users):
            bm_users.append(demo)
        for user in bm_users:
            db.add(
                PostBookmark(
                    post_id=post.id,
                    user_id=user.id,
                    created_at=created_at + timedelta(minutes=rng.randint(10, 220)),
                )
            )
        post.bookmark_count = len(bm_users)

        # comments
        comments_for_post: list[Comment] = []
        for local_idx, (username, minutes_after, content, reply_to) in enumerate(
            SEED_COMMENTS.get(idx, [])
        ):
            commenter = users[username]
            comment_time = min(
                created_at + timedelta(minutes=minutes_after),
                now - timedelta(minutes=2),
            )
            parent_id = None
            reply_to_username = None
            if reply_to is not None and reply_to < len(comments_for_post):
                target = comments_for_post[reply_to]
                parent_id = target.parent_id if target.parent_id is not None else target.id
                reply_to_username = target.author.username if isinstance(target.author, User) else users[
                    SEED_COMMENTS[idx][reply_to][0]
                ].username
            comment = Comment(
                post_id=post.id,
                user_id=commenter.id,
                parent_id=parent_id,
                reply_to_username=reply_to_username,
                content=content,
                created_at=comment_time,
            )
            db.add(comment)
            db.flush()
            comments_for_post.append(comment)
        post.comment_count = len(comments_for_post)

    # follows
    demo_follows = ["桃子汽水", "工位摸鱼王", "晚八点树洞"]
    for name in demo_follows:
        db.add(Follow(follower_id=demo.id, following_id=users[name].id, created_at=now - timedelta(days=3)))
    for user in all_users:
        if user.id == demo.id:
            continue
        targets = [u for u in all_users if u.id != user.id]
        rng.shuffle(targets)
        for target in targets[: rng.randint(1, 4)]:
            if target.id == user.id:
                continue
            exists = db.scalar(
                select(Follow).where(
                    Follow.follower_id == user.id, Follow.following_id == target.id
                )
            )
            if not exists:
                db.add(
                    Follow(
                        follower_id=user.id,
                        following_id=target.id,
                        created_at=now - timedelta(days=rng.randint(1, 20)),
                    )
                )

    db.commit()
    return True