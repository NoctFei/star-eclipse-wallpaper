using System;
using System.Collections.Generic;
using System.ComponentModel;
using Microsoft.Web.WebView2.Core;
using System.IO;
using System.Threading.Tasks;
using System.Globalization;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// 只在 Explorer 的图标层下方创建自己的窗口，不写注册表、壁纸路径或启动项。
internal sealed class Desktop : NativeWindow, IDisposable
{
    private const int Child = 0x40000000, Layered = 0x80000, NoActivate = 0x08000000;
    private const int WmErase = 20, WmDestroy = 2, WmHitTest = 132;
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    private readonly Stopwatch clock = Stopwatch.StartNew();

    private readonly EventWaitHandle activate;
    private readonly EventWaitHandle exitSignal;
    private bool wantPanel;
    private double nextLayerCheck;
    private Form panel;
    private Button panelToggle;
    private Label panelStatus;
    private PictureBox panelImage;
    private static readonly string[] themeNames={"赤红","地狱黑","芭比粉","绯红","星海蓝","奶桃粉","月白","翡翠青"};
    private static readonly string[] formNames={"星翼","天仪","荆冠","棱镜","星盘"};
    private readonly Color[] themeColors={Color.FromArgb(177,43,23),Color.FromArgb(35,38,49),Color.FromArgb(189,17,91),Color.FromArgb(119,16,39),
        Color.FromArgb(11,78,133),Color.FromArgb(255,178,198),Color.FromArgb(221,233,245),Color.FromArgb(3,104,87)};
    private readonly ToolStripMenuItem[] themeOptions=new ToolStripMenuItem[themeNames.Length];
    private readonly Button[] themeButtons=new Button[themeNames.Length];
    private readonly ToolStripMenuItem[] formOptions=new ToolStripMenuItem[formNames.Length];
    private readonly Button[] formButtons=new Button[formNames.Length];
    private int theme,formIndex,previewRequest,scope=-1;
    private bool captureBusy;
    // 本地配色和桌面状态保存在同一目录，路径在启动后解析。
    private static string Preference { get { return Path.Combine(Cache,"主题.txt"); } }
    private static string FormPreference { get { return Path.Combine(Cache,"形态.txt"); } }
    private readonly ToolStripMenuItem screenMenu=new ToolStripMenuItem("应用到");
    private ComboBox screenPicker;
    private bool syncingPicker,arranging;
    private double layoutStarted;
    private sealed class View
    {
        internal string Device,Name,ThemePath,FormPath;
        internal Rectangle Bounds,Work;
        internal CoreWebView2Controller Controller;
        internal CoreWebView2 Page;
        internal int Theme,Form;
        internal bool Ready,Covered;
    }
    private readonly List<View> views=new List<View>();
    private CoreWebView2Environment engine;
    private static bool verifyThemes;
    private readonly NotifyIcon tray = new NotifyIcon();
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly ToolStripMenuItem pause = new ToolStripMenuItem("暂停跟随");
    private readonly Icon icon;
    private readonly IntPtr parent, icons;
    private readonly ToolStripMenuItem clockMenu = new ToolStripMenuItem("显示时间");
    private bool loaded, covered, lastDown, lastValid, layoutOk;
    private Point lastPoint = new Point(Int32.MinValue, Int32.MinValue);
    private double lastNotify, nextSample;
    private static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Cache = Path.Combine(Home,".data");
    private static readonly string Status = Path.Combine(Cache,"运行状态.txt");
    private readonly Uri localPage = new Uri(Path.Combine(Home,"星蚀.html"));
    private static bool proof;
    private static string result = "正在启动";
    private Rectangle bounds;
    private bool paused, closing;
    private double checkAt;


    // 查询桌面直接子窗口，避免把普通应用的工作窗口当作桌面。
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string name,string caption);
    // 获取当前会话中由资源管理器管理的桌面。
    [DllImport("user32.dll")]
    private static extern IntPtr GetShellWindow();
    // 只读检查桌面的合成方式，区分新旧版资源管理器。
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")]
    private static extern int GetWindowLong(IntPtr window,int index);
    // 读取窗口相对位置以核实图标始终位于壁纸之上。
    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr window,int relation);
    // 核实桌面层是否仍然存在。
    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr window);
    // 过滤旧系统上隐藏的 WorkerW。
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
    // 将显示器左上角从屏幕物理坐标转换到宿主客户区。
    [DllImport("user32.dll")]
    private static extern bool ScreenToClient(IntPtr handle,ref Point point);
    // 设置本程序窗口的层级和尺寸，不激活窗口。
    [DllImport("user32.dll", SetLastError=true)]
    private static extern bool SetWindowPos(IntPtr handle,IntPtr insertAfter,int x,int y,int width,int height,int flags);
    // 使新版桌面上的壁纸具有独立的合成表面。
    [DllImport("user32.dll", SetLastError=true)]
    private static extern bool SetLayeredWindowAttributes(IntPtr handle,int color,byte opacity,int flags);
    // 通知 Explorer 暂时把背景移到单独的 WorkerW。仅检查窗口顺序无法判断图标层是否仍绘有原壁纸。
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", SetLastError=true)]
    private static extern IntPtr SendMessageTimeout(IntPtr target,uint message,IntPtr wParam,IntPtr lParam,
        uint flags,uint timeout,out UIntPtr result);

    // 新桌面上图标和系统背景最初共用表面。只在缺少独立背景时请求拆分，不改系统壁纸。
    private static bool EnsureBackground(IntPtr shell)
    {
        if(shell==IntPtr.Zero || shell!=GetShellWindow())return false;
        IntPtr worker=FindWindowEx(shell,IntPtr.Zero,"WorkerW",null);
        if(worker!=IntPtr.Zero&&IsWindowVisible(worker))return true;
        UIntPtr reply;
        // 这两个请求必须按顺序发送。超时后检查实际窗口，避免把超时误报为成功。
        SendMessageTimeout(shell,0x052C,(IntPtr)13,IntPtr.Zero,2,1000,out reply);
        SendMessageTimeout(shell,0x052C,(IntPtr)13,(IntPtr)1,2,1000,out reply);
        for(int attempt=0;attempt<12;attempt++){
            worker=FindWindowEx(shell,IntPtr.Zero,"WorkerW",null);
            if(worker!=IntPtr.Zero&&IsWindowVisible(worker)){
                Trace.TraceInformation("桌面背景已分离 等待次数={0}",attempt);
                return true;
            }
            Thread.Sleep(25);
        }
        Trace.TraceWarning("资源管理器未提供独立桌面背景层");
        return false;
    }

    // 确认图标在前、壁纸在中、系统背景在后。资源管理器重建背景时重新排列自己的窗口。
    private bool CheckLayer(bool restore)
    {
        if(icons==IntPtr.Zero)return IsWindow(parent)&&IsWindowVisible(parent);
        if(!IsWindow(icons)||GetParent(icons)!=parent)return false;
        IntPtr back=FindWindowEx(parent,IntPtr.Zero,"WorkerW",null);
        if(back==IntPtr.Zero||!IsWindowVisible(back)){
            if(!restore||!EnsureBackground(parent))return false;
            back=FindWindowEx(parent,IntPtr.Zero,"WorkerW",null);
        }
        if(restore&&(GetWindow(Handle,3)!=icons||!IsWindowVisible(Handle))){
            if(!SetWindowPos(Handle,icons,0,0,0,0,0x53))return false;
        }
        if(GetWindow(Handle,3)!=icons||!IsWindowVisible(Handle))return false;
        for(IntPtr w=GetWindow(Handle,2);w!=IntPtr.Zero;w=GetWindow(w,2))
            if(w==back)return true;
        return false;
    }

    // 新版桌面需要独立的背景层。旧版只使用已有且可见的独立背景层。
    internal static IntPtr FindHost(out IntPtr iconLayer)
    {
        IntPtr shell = GetShellWindow();
        iconLayer = IntPtr.Zero;
        if (shell == IntPtr.Zero) return IntPtr.Zero;
        IntPtr view = FindWindowEx(shell,IntPtr.Zero,"SHELLDLL_DefView",null);
        if (view != IntPtr.Zero && (GetWindowLong(shell,-20) & 0x200000)!=0 &&
            (GetWindowLong(view,-20) & Layered)!=0)
        {
            if(!EnsureBackground(shell))return IntPtr.Zero;
            iconLayer = view;
            return shell;
        }
        IntPtr worker = IntPtr.Zero;
        while ((worker=FindWindowEx(IntPtr.Zero,worker,"WorkerW",null))!=IntPtr.Zero)
        {
            if (FindWindowEx(worker,IntPtr.Zero,"SHELLDLL_DefView",null)==IntPtr.Zero) continue;
            IntPtr back = FindWindowEx(IntPtr.Zero,worker,"WorkerW",null);
            if (back!=IntPtr.Zero && IsWindowVisible(back) &&
                FindWindowEx(back,IntPtr.Zero,"SHELLDLL_DefView",null)==IntPtr.Zero) return back;
        }
        return IntPtr.Zero;
    }

    // 仅读取当前前台窗口，用于避免在应用内长按时触发桌面效果。
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    // 查询指针命中的窗口，遮挡时中止蓄力。
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point p);
    // 判定命中目标是否属于桌面图标视图。
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr child);
    // 读出前台窗口边界，只在完全遮住主屏时节省渲染开销。
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr handle,out Rect r);
    // 识别最大化应用以及无边框全屏窗口。
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr handle);
    // 仅检测左键是否按住，既不拦截也不模拟鼠标事件。
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    // 重核窗口层级时只操作程序自己的窗口。
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr window);
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect {public int L,T,R,B;}

    // 覆盖写入最后状态，不保存鼠标坐标和个人信息。
    private static void Record(string status)
    {
        result=status;
        Trace.TraceInformation("星蚀 状态={0}",status);
        try { File.WriteAllText(Status, DateTime.Now.ToString("HH:mm:ss")+"  "+status,new System.Text.UTF8Encoding(false)); }
        catch(IOException){ Trace.TraceWarning("运行状态写入失败"); }
        catch(UnauthorizedAccessException){ Trace.TraceWarning("运行状态目录只读"); }
    }

    // 托盘始终可用于恢复原背景。内容页和渲染库均从本地加载。
    public Desktop(EventWaitHandle showSignal,EventWaitHandle closeSignal,IntPtr host,IntPtr iconLayer)
    {
        activate=showSignal;
        exitSignal=closeSignal;
        wantPanel=!proof;
        parent=host;
        icons=iconLayer;
        PopulateViews(CurrentScreens());
        icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        tray.Icon=icon;
        tray.Text="星蚀 · 长按瞳孔三秒后松开";
        pause.Text="暂停动画";
        pause.Click+=PauseClick;
        // 通过通知区可重新打开同一控制面板。
        menu.Items.Add("打开控制窗",null,delegate { ShowPanel(); });
        menu.Items.Add(screenMenu);
        FillScreens();
        theme=views[0].Theme;
        formIndex=views[0].Form;
        var colorMenu=new ToolStripMenuItem("切换配色");
        for(int i=0;i<themeNames.Length;i++){
            var item=new ToolStripMenuItem(themeNames[i]){Tag=i,Checked=theme==i};
            item.Click+=ChoiceClick;
            themeOptions[i]=item;
            colorMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(colorMenu);
        var formMenu=new ToolStripMenuItem("切换形态");
        for(int i=0;i<formNames.Length;i++){
            var item=new ToolStripMenuItem(formNames[i]){Tag=i,Checked=formIndex==i};
            item.Click+=ChoiceClick;
            formOptions[i]=item;
            formMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(formMenu);
        menu.Items.Add("重播入场",null,ReplayClick);
        menu.Items.Add(pause);
        clockMenu.CheckOnClick=true;
        clockMenu.Click+=ClockClick;
        menu.Items.Add(clockMenu);
        menu.Items.Add("退出并恢复桌面",null,ExitClick);
        UpdateThemeButtons();
        tray.ContextMenuStrip=menu;
        timer.Tick+=Tick;
        timer.Interval=32;
    }

    // 主屏排在首位，其余按桌面物理位置排序。
    private static Screen[] CurrentScreens()
    {
        Screen[] screens=(Screen[])Screen.AllScreens.Clone();
        Array.Sort(screens,delegate(Screen a,Screen b){
            if(a.Primary!=b.Primary)return a.Primary?-1:1;
            int x=a.Bounds.X.CompareTo(b.Bounds.X);
            return x!=0?x:a.Bounds.Y.CompareTo(b.Bounds.Y);
        });
        return screens;
    }

    // 每台显示器分别保留配色与形态。副屏初次启动沿用主屏设置。
    private void PopulateViews(Screen[] screens)
    {
        if(screens.Length==0)throw new InvalidOperationException("未检测到显示器");
        views.Clear();
        bounds=screens[0].Bounds;
        for(int i=0;i<screens.Length;i++){
            Screen display=screens[i];
            bounds=Rectangle.Union(bounds,display.Bounds);
            string device=Path.GetFileName(display.DeviceName);
            if(String.IsNullOrWhiteSpace(device)||device.IndexOfAny(Path.GetInvalidFileNameChars())>=0)
                device="屏幕"+(i+1).ToString(CultureInfo.InvariantCulture);
            string themePath=i==0?Preference:Path.Combine(Cache,device+"-主题.txt");
            string formPath=i==0?FormPreference:Path.Combine(Cache,device+"-形态.txt");
            var view=new View{Device=display.DeviceName,Name=i==0?"主屏":"副屏 "+i.ToString(CultureInfo.InvariantCulture),
                Bounds=display.Bounds,Work=display.WorkingArea,ThemePath=themePath,FormPath=formPath};
            if(i==0){
                view.Theme=ReadChoice(themePath,themeNames.Length);
                view.Form=ReadChoice(formPath,formNames.Length);
            }else{
                view.Theme=File.Exists(themePath)?ReadChoice(themePath,themeNames.Length):views[0].Theme;
                view.Form=File.Exists(formPath)?ReadChoice(formPath,formNames.Length):views[0].Form;
            }
            views.Add(view);
        }
        scope=-1;
        Trace.TraceInformation("显示器布局已读取 数量={0} 虚拟桌面={1}",views.Count,bounds);
    }

    // 将显示器的虚拟桌面坐标转成宿主窗口内的像素坐标。
    private Rectangle ViewBox(View view)
    {
        Rectangle result=view.Bounds;
        result.Offset(-bounds.Left,-bounds.Top);
        return result;
    }

    // 托盘和控制窗共用显示器范围，并同步更新已勾选项。
    private void FillScreens()
    {
        screenMenu.DropDownItems.Clear();
        var all=new ToolStripMenuItem("全部屏幕"){Tag=-1,Checked=scope<0};
        all.Click+=ScreenClick;
        screenMenu.DropDownItems.Add(all);
        for(int i=0;i<views.Count;i++){
            var item=new ToolStripMenuItem(views[i].Name+" · "+Path.GetFileName(views[i].Device)){Tag=i,Checked=scope==i};
            item.Click+=ScreenClick;
            screenMenu.DropDownItems.Add(item);
        }
        syncingPicker=true;
        try{
            if(screenPicker!=null&&!screenPicker.IsDisposed){
                screenPicker.Items.Clear();
                screenPicker.Items.Add("全部屏幕");
                foreach(View view in views)screenPicker.Items.Add(view.Name+" · "+Path.GetFileName(view.Device));
                screenPicker.SelectedIndex=scope+1;
            }
        }finally{syncingPicker=false;}
    }

    // 切换界面当前的作用屏幕。选择范围本身不改变已经保存的外观。
    private void SelectScope(int index)
    {
        if(index<-1||index>=views.Count)return;
        scope=index;
        View current=views[Math.Max(0,scope)];
        theme=current.Theme;formIndex=current.Form;
        foreach(ToolStripItem item in screenMenu.DropDownItems)
            if(item is ToolStripMenuItem) ((ToolStripMenuItem)item).Checked=(int)((ToolStripMenuItem)item).Tag==scope;
        syncingPicker=true;
        try{if(screenPicker!=null&&!screenPicker.IsDisposed)screenPicker.SelectedIndex=scope+1;}
        finally{syncingPicker=false;}
        UpdateThemeButtons();
        RefreshPreview(240);
    }

    // 菜单项和组合框统一设置应用范围。
    private void ScreenClick(object sender,EventArgs args)
    {
        SelectScope((int)((ToolStripMenuItem)sender).Tag);
    }

    // 初始化时先创建覆盖虚拟桌面的宿主窗口，所有屏幕首帧就绪后放到图标下方。
    public void Start()
    {
        Point origin=bounds.Location;
        if(!ScreenToClient(parent,ref origin))throw new InvalidOperationException();
        CreateHandle(new CreateParams {Caption="星蚀 · 赤曜",Parent=parent,X=origin.X,Y=origin.Y,Width=bounds.Width,Height=bounds.Height,
            Style=Child|0x02000000,ExStyle=NoActivate|0x80|(icons!=IntPtr.Zero?Layered:0)});
        if(icons!=IntPtr.Zero&&!SetLayeredWindowAttributes(Handle,0,255,2))throw new Win32Exception();
        if(!SetWindowPos(Handle,icons,origin.X,origin.Y,bounds.Width,bounds.Height,0x10))throw new Win32Exception();
        tray.Visible=true;
        timer.Start();
        Application.Idle+=Initialize;
    }

    // 在消息循环启动后建立一个共享运行时和每屏独立画布。
    private async void Initialize(object sender,EventArgs args)
    {
        Application.Idle-=Initialize;
        try{
            Record("正在初始化本地渲染器  屏幕数="+views.Count);
            engine=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Cache,"渲染缓存"),null);
            if(!closing)await OpenViews();
        }catch(Exception ex){if(!closing)Fail(ex);}
    }

    // 每个 WebView2 控制器只占本显示器的物理像素区域。
    private async Task OpenViews()
    {
        arranging=true;
        layoutStarted=clock.Elapsed.TotalSeconds;
        try{
            foreach(View view in views){
                var created=await engine.CreateCoreWebView2ControllerAsync(Handle);
                if(closing){created.Close();return;}
                view.Controller=created;
                created.BoundsMode=CoreWebView2BoundsMode.UseRawPixels;
                created.Bounds=ViewBox(view);
                created.DefaultBackgroundColor=Color.FromArgb(255,8,0,1);
                created.IsVisible=true;
                CoreWebView2 page=created.CoreWebView2;
                view.Page=page;
                page.Settings.AreDefaultContextMenusEnabled=false;
                page.Settings.AreDevToolsEnabled=false;
                page.Settings.IsZoomControlEnabled=false;
                page.Settings.IsStatusBarEnabled=false;
                page.WebMessageReceived+=MessageFromScene;
                page.NavigationStarting+=CheckNavigation;
                page.ProcessFailed+=EngineFailed;
                page.Navigate(localPage.AbsoluteUri);
            }
        }finally{arranging=false;}
    }

    // 拔插显示器或更改分辨率时，仅重建自己的视图控制器。
    private void CloseViews()
    {
        previewRequest++;
        foreach(View view in views){
            if(view.Page!=null){
                view.Page.WebMessageReceived-=MessageFromScene;
                view.Page.NavigationStarting-=CheckNavigation;
                view.Page.ProcessFailed-=EngineFailed;
            }
            if(view.Controller!=null)view.Controller.Close();
            view.Page=null;view.Controller=null;view.Ready=false;
        }
    }

    // 比较设备名和物理边界。屏幕移动或拔插后重新计算虚拟桌面。
    private bool LayoutChanged(Screen[] screens)
    {
        if(screens.Length!=views.Count)return true;
        for(int i=0;i<views.Count;i++){
            if(views[i].Device!=screens[i].DeviceName||views[i].Bounds!=screens[i].Bounds)return true;
            views[i].Work=screens[i].WorkingArea;
        }
        return false;
    }

    // 移动并调整宿主窗口，再按新坐标重建各屏渲染控制器。
    private async void ChangeLayout(Screen[] screens)
    {
        if(closing||arranging||screens.Length==0)return;
        loaded=false;
        try{
            CloseViews();
            PopulateViews(screens);
            FillScreens();
            UpdateThemeButtons();
            Point origin=bounds.Location;
            if(!ScreenToClient(parent,ref origin)||!SetWindowPos(Handle,icons,origin.X,origin.Y,bounds.Width,bounds.Height,0x10))
                throw new Win32Exception();
            Record("正在更新屏幕布局  数量="+views.Count);
            await OpenViews();
        }catch(Exception ex){if(!closing)Fail(ex);}
    }

    // 只允许当前程序的离线壁纸页面。
    private void CheckNavigation(object sender,CoreWebView2NavigationStartingEventArgs e)
    {
        if(!localPage.Equals(new Uri(e.Uri)))e.Cancel=true;
    }

    // 引擎非预期结束时撤销自己的覆盖层。
    private void EngineFailed(object sender,CoreWebView2ProcessFailedEventArgs e)
    {
        if(closing)return;
        Trace.TraceWarning("渲染引擎异常 类型={0}",e.ProcessFailedKind);
        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited||
            e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)Fail(new InvalidOperationException());
    }

    // 各屏画布全部就绪后再显示宿主，防止副屏初始化期间露出黑块。
    private async void MessageFromScene(object sender,CoreWebView2WebMessageReceivedEventArgs e)
    {
        try{
            if(closing||!localPage.Equals(new Uri(e.Source)))return;
            if(e.TryGetWebMessageAsString()!="ready")return;
            bool allReady=true;
            foreach(View view in views){
                if(sender==view.Page)view.Ready=true;
                allReady&=view.Ready;
            }
            if(!allReady||loaded)return;
            if(!SetWindowPos(Handle,icons,0,0,0,0,0x10|0x40|0x1|0x2))throw new Win32Exception();
            if(!CheckLayer(true))throw new InvalidOperationException("桌面背景未分离");
            loaded=layoutOk=true;
            foreach(View view in views)view.Covered=!proof&&Covered(view);
            covered=views.TrueForAll(delegate(View v){return v.Covered;});
            Record("运行中  已核验背景与图标分层  屏幕数="+views.Count+"  虚拟桌面="+bounds);
            State();
            if(wantPanel){wantPanel=false;ShowPanel();}
            else if(panel!=null)RefreshPreview(1300);
            if(proof){
                await Task.Delay(2450);
                if(!closing&&loaded)await CaptureViews("首帧");
                if(verifyThemes&&!closing)await VerifyModes();
            }
        } catch(Exception ex){Fail(ex);}
    }

    // 各显示器分别截取自身的 WebView2 画布，绝不包含系统桌面或其他窗口。
    private async Task CaptureViews(string name)
    {
        for(int i=0;i<views.Count&&!closing&&loaded;i++){
            View view=views[i];
            if(view.Controller.Bounds!=ViewBox(view))throw new InvalidOperationException("显示器渲染边界不匹配");
            string suffix=i==0?"":"-副屏"+i.ToString(CultureInfo.InvariantCulture);
            using(var file=File.Create(Path.Combine(Cache,name+suffix+".png")))
                await view.Page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
        }
    }

    // 首次启动或旧版缺少形态文件时返回首项。损坏的编号不能作为菜单下标。
    private static int ReadChoice(string path,int count)
    {
        if(!File.Exists(path))return 0;
        try{
            int value;
            if(Int32.TryParse(File.ReadAllText(path),out value)&&value>=0&&value<count)return value;
            Trace.TraceWarning("偏好编号无效 文件={0} 已使用首项",Path.GetFileName(path));
        }catch(IOException){Trace.TraceWarning("偏好读取失败 文件={0}",Path.GetFileName(path));}
        catch(UnauthorizedAccessException){Trace.TraceWarning("偏好读取受限 文件={0}",Path.GetFileName(path));}
        return 0;
    }

    // 实际驱动托盘状态检查全部配色和形态，结束后恢复各屏偏好。
    private async Task VerifyModes()
    {
        int savedScope=scope;
        int[] savedThemes=views.ConvertAll(delegate(View v){return v.Theme;}).ToArray();
        int[] savedForms=views.ConvertAll(delegate(View v){return v.Form;}).ToArray();
        try{
            for(int i=0;i<themeNames.Length&&!closing;i++){
                scope=-1;
                ApplyChoice(false,i);
                await Task.Delay(950);
                await CaptureViews("校验-"+themeNames[i]);
            }
            for(int i=0;i<formNames.Length&&!closing;i++){
                scope=-1;
                ApplyChoice(true,i);
                await Task.Delay(950);
                await CaptureViews("形态-"+formNames[i]);
            }
            if(views.Count>1&&!closing){
                // 全屏扫描以最后一项结束，先恢复原选择，再验证单屏设置互不影响。
                for(int i=0;i<views.Count;i++){views[i].Theme=savedThemes[i];views[i].Form=savedForms[i];}
                scope=0;
                SyncScope();
                State();
                await Task.Delay(550);
                int mainTheme=(savedThemes[0]+1)%themeNames.Length;
                ApplyChoice(false,mainTheme);
                await Task.Delay(550);
                if(!await ViewMatches(views[0],mainTheme,savedForms[0])||
                    !await ViewMatches(views[1],savedThemes[1],savedForms[1]))
                    throw new InvalidOperationException("主屏配色修改影响了其他屏幕");
                scope=1;
                int subForm=(savedForms[1]+1)%formNames.Length;
                ApplyChoice(true,subForm);
                await Task.Delay(550);
                if(!await ViewMatches(views[0],mainTheme,savedForms[0])||
                    !await ViewMatches(views[1],savedThemes[1],subForm))
                    throw new InvalidOperationException("副屏形态修改影响了其他屏幕");
                Record("副屏独立范围校验已通过");
            }
        }finally{
            if(!closing&&views.Count==savedThemes.Length){
                for(int i=0;i<views.Count;i++){views[i].Theme=savedThemes[i];views[i].Form=savedForms[i];}
                scope=savedScope;
                SyncScope();
                State();
                verifyThemes=false;
                Record("运行中  多屏校验已完成  屏幕数="+views.Count);
            }
        }
    }

    // 读取当前页面的逻辑选择值，验证切换一个屏幕不会改动相邻视图。
    private async Task<bool> ViewMatches(View view,int expectedTheme,int expectedForm)
    {
        string value=await view.Page.ExecuteScriptAsync("String(theme)+','+String(form)");
        return String.Equals(value.Trim('"'),expectedTheme.ToString(CultureInfo.InvariantCulture)+","+
            expectedForm.ToString(CultureInfo.InvariantCulture),StringComparison.Ordinal);
    }

    // 点击颜色或形态时按所选作用范围分别写入显示器偏好。
    private void ChoiceClick(object sender,EventArgs args)
    {
        var item=sender as ToolStripMenuItem;
        int index=(int)(item==null?((Button)sender).Tag:item.Tag);
        bool isForm=Array.IndexOf(formOptions,sender)>=0||Array.IndexOf(formButtons,sender)>=0;
        ApplyChoice(isForm,index);
        RefreshPreview(isForm?950:750);
    }

    // 所有屏幕可统一设定，或只修改下拉菜单选中的某一台显示器。
    private void ApplyChoice(bool isForm,int index)
    {
        int first=scope<0?0:scope,last=scope<0?views.Count-1:scope;
        for(int i=first;i<=last;i++){
            View view=views[i];
            if(isForm){view.Form=index;SaveChoice(view.FormPath,index);}
            else{view.Theme=index;SaveChoice(view.ThemePath,index);}
        }
        SyncScope();
        State();
        Record("外观已切换  作用屏幕="+(scope<0?"全部":views[scope].Name)+"  配色="+themeNames[theme]+"  形态="+formNames[formIndex]);
    }

    // 更新全局控件的当前状态为选中屏幕，颜色和形态分别保存。
    private void SyncScope()
    {
        View current=views[Math.Max(0,scope)];
        theme=current.Theme;formIndex=current.Form;
        UpdateThemeButtons();
        FillScreens();
    }

    // 只保存本地偏好，不写入注册表或系统显示配置。
    private void SaveChoice(string path,int value)
    {
        if(verifyThemes)return;
        try{File.WriteAllText(path,value.ToString(CultureInfo.InvariantCulture),new System.Text.UTF8Encoding(false));}
        catch(IOException){Trace.TraceWarning("偏好保存失败 文件={0}",Path.GetFileName(path));}
        catch(UnauthorizedAccessException){Trace.TraceWarning("偏好目录只读 文件={0}",Path.GetFileName(path));}
    }

    // 同步形态和配色选中状态，关闭控制窗后只维护托盘菜单。
    private void UpdateThemeButtons()
    {
        for(int i=0;i<themeNames.Length;i++){
            themeOptions[i].Checked=i==theme;
            Button b=themeButtons[i];
            if(b==null||b.IsDisposed)continue;
            b.Text=themeNames[i];
            b.BackColor=themeColors[i];
            b.FlatAppearance.BorderSize=i==theme?2:0;
            b.FlatAppearance.BorderColor=Color.FromArgb(255,231,210);
        }
        for(int i=0;i<formNames.Length;i++){
            formOptions[i].Checked=i==formIndex;
            Button b=formButtons[i];
            if(b==null||b.IsDisposed)continue;
            b.BackColor=i==formIndex?Color.FromArgb(88,47,60):Color.FromArgb(49,34,41);
            b.FlatAppearance.BorderSize=i==formIndex?2:0;
            b.FlatAppearance.BorderColor=Color.FromArgb(255,231,210);
        }
        if(panelStatus!=null)panelStatus.Text=(paused?"已暂停":"运行中")+"  ·  "+(scope<0?"全部屏幕":views[scope].Name)+"  ·  "+formNames[formIndex]+"  ·  "+themeNames[theme];
    }

    // 等待入场或颜色过渡结束后截取本程序的当前画面。快速切换时舍弃过期的预览。
    private async void RefreshPreview(int delay)
    {
        if(panelImage==null||!loaded||closing)return;
        int ticket=++previewRequest;
        try{
            await Task.Delay(delay);
            while(captureBusy&&ticket==previewRequest&&!closing)await Task.Delay(50);
            if(closing||ticket!=previewRequest||panelImage==null||views.Count==0)return;
            View view=views[Math.Max(0,scope)];
            if(view.Page==null)return;
            captureBusy=true;
            try{
                using(var memory=new MemoryStream()){
                    await view.Page.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,memory);
                    if(closing||ticket!=previewRequest||panelImage==null||panelImage.IsDisposed)return;
                    memory.Position=0;
                    using(var frame=Image.FromStream(memory)){
                        Image previous=panelImage.Image;
                        panelImage.Image=new Bitmap(frame,720,405);
                        if(previous!=null)previous.Dispose();
                    }
                }
            }finally{captureBusy=false;}
        }catch(Exception error){
            Trace.TraceWarning("画面预览暂不可用 类型={0}",error.GetType().Name);
        }
    }

    // 在用户点重播后回到桌面，等窗口收起再发送指令，确保看得到从星云冲出的过程。
    private async void ReplayClick(object sender,EventArgs e)
    {
        if(!loaded||closing)return;
        if(paused)PauseClick(sender,e);
        RevealDesktop(sender,e);
        await Task.Delay(410);
        if(closing||views.Count==0)return;
        foreach(View view in views)view.Covered=Covered(view);
        covered=views.TrueForAll(delegate(View view){return view.Covered;});
        State();
        foreach(View view in views)view.Page.PostWebMessageAsJson("{\"type\":\"replay\"}");
        Record("重播入场  当前配色="+themeNames[theme]);
    }

    // 打开已有实例的控制窗，展示渲染器的当前画面和独立的退出按钮。
    private void ShowPanel()
    {
        if(!loaded||closing){wantPanel=true;return;}
        if(panel!=null&&!panel.IsDisposed){
            panel.WindowState=FormWindowState.Normal;
            panel.Show();
            panel.Activate();
            RefreshPreview(300);
            return;
        }
        var window=new Form {
            Text="星蚀 · 深空之眼",Icon=icon,ClientSize=new Size(720,670),
            FormBorderStyle=FormBorderStyle.FixedSingle,MaximizeBox=false,
            BackColor=Color.FromArgb(20,14,17),ForeColor=Color.White,
            StartPosition=FormStartPosition.CenterScreen,AutoScaleMode=AutoScaleMode.None,
            Font=new Font("Microsoft YaHei UI",10)
        };
        panel=window;
        var preview=new PictureBox {Bounds=new Rectangle(0,0,720,405),SizeMode=PictureBoxSizeMode.Zoom,BackColor=Color.Black};
        panelImage=preview;
        var status=new Label {Bounds=new Rectangle(19,412,500,28),Text=paused?"动画已暂停":"动态壁纸已启用",Font=new Font("Microsoft YaHei UI",11,FontStyle.Bold)};
        var hint=new Label {Bounds=new Rectangle(20,442,680,23),Text="移到瞳孔中央，按住左键 3 秒；切换屏幕后每块屏幕可单独设置。",ForeColor=Color.FromArgb(219,192,183)};
        var replayButton=new Button{Text="重播入场",Bounds=new Rectangle(565,410,135,32),BackColor=Color.FromArgb(64,42,44),FlatStyle=FlatStyle.Flat};
        replayButton.FlatAppearance.BorderSize=0;
        replayButton.Click+=ReplayClick;
        window.Controls.Add(replayButton);
        var screenLabel=new Label{Text="应用到",Bounds=new Rectangle(20,473,66,30),TextAlign=ContentAlignment.MiddleLeft,
            ForeColor=Color.FromArgb(236,204,201)};
        screenPicker=new ComboBox{Bounds=new Rectangle(91,473,324,30),DropDownStyle=ComboBoxStyle.DropDownList,
            BackColor=Color.FromArgb(49,34,41),ForeColor=Color.White,FlatStyle=FlatStyle.Flat,Font=new Font("Microsoft YaHei UI",9)};
        screenPicker.SelectedIndexChanged+=delegate{
            if(!syncingPicker&&screenPicker.SelectedIndex>=0)SelectScope(screenPicker.SelectedIndex-1);
        };
        window.Controls.AddRange(new Control[]{screenLabel,screenPicker});
        FillScreens();
        // 颜色与形态分行排列，屏幕范围单独选择。
        for(int row=0;row<2;row++){
            int y=row==0?511:559;
            var names=row==0?formNames:themeNames;
            var buttons=row==0?formButtons:themeButtons;
            window.Controls.Add(new Label{Text=row==0?"形态":"配色",Bounds=new Rectangle(19,y,68,41),
                TextAlign=ContentAlignment.MiddleLeft,ForeColor=Color.FromArgb(236,204,201)});
            int pitch=608/names.Length;
            for(int i=0;i<names.Length;i++){
                var option=new Button{Tag=i,Text=names[i],Bounds=new Rectangle(91+pitch*i,y,pitch-7,41),
                    ForeColor=Color.White,FlatStyle=FlatStyle.Flat,Cursor=Cursors.Hand,Font=new Font("Microsoft YaHei UI",8.5f)};
                option.Click+=ChoiceClick;
                buttons[i]=option;
                window.Controls.Add(option);
            }
        }
        var desktop=new Button{Text="查看桌面",Bounds=new Rectangle(20,615,210,40),BackColor=Color.FromArgb(188,43,27),FlatStyle=FlatStyle.Flat};
        var toggle=new Button{Text=pause.Text,Bounds=new Rectangle(253,615,210,40),BackColor=Color.FromArgb(54,40,42),FlatStyle=FlatStyle.Flat};
        var quit=new Button{Text="退出壁纸",Bounds=new Rectangle(486,615,214,40),BackColor=Color.FromArgb(54,40,42),FlatStyle=FlatStyle.Flat};
        foreach(Button b in new[]{desktop,toggle,quit})b.FlatAppearance.BorderSize=0;
        desktop.Click+=RevealDesktop;
        // 与托盘复用同一暂停状态，避免两个入口显示相反的操作。
        toggle.Click+=delegate(object source,EventArgs e){PauseClick(source,e);};
        quit.Click+=ExitClick;
        panelToggle=toggle;
        panelStatus=status;
        UpdateThemeButtons();
        window.Controls.AddRange(new Control[]{preview,status,hint,desktop,toggle,quit});
        // 只关闭预览窗口，释放本次截图，不影响桌面实例。
        window.FormClosed+=delegate {
            if(preview.Image!=null)preview.Image.Dispose();
            panel=null;
            panelToggle=null;
            panelImage=null;
            screenPicker=null;
            previewRequest++;
            panelStatus=null;
        };
        window.Show();
        window.Activate();
        Trace.TraceInformation("壁纸控制窗已打开 暂停={0}",paused);
        covered=false;
        State();
        RefreshPreview(clock.Elapsed.TotalSeconds<3.65?2300:420);
    }

    // 由查看桌面和重播按钮调用，收起普通窗口以露出桌面。
    private void RevealDesktop(object sender,EventArgs args)
    {
        if(panel!=null)panel.Close();
        try{
            Type shellType=Type.GetTypeFromProgID("Shell.Application",true);
            object shell=shellType==null?null:Activator.CreateInstance(shellType);
            if(shell==null)throw new InvalidOperationException();
            try{shellType.InvokeMember("MinimizeAll",System.Reflection.BindingFlags.InvokeMethod,null,shell,null);}
            finally{Marshal.FinalReleaseComObject(shell);}
        }catch(Exception e){
            Trace.TraceWarning("显示桌面失败 类型={0}",e.GetType().Name);
            tray.ShowBalloonTip(3000,"星蚀","请按 Win + D 查看桌面。",ToolTipIcon.Info);
        }
    }

    // 在桌面层变化或重新双击时重新检查，失败时明确提示，不静默留在托盘。
    private void RestoreLayer()
    {
        layoutOk=CheckLayer(true);
        if(!layoutOk){Fail(new InvalidOperationException("桌面背景未分离"));return;}
        if(wantPanel){
            wantPanel=false;
            Record("运行中  已复核桌面背景层  已打开控制窗");
            ShowPanel();
        }
    }

    // 桌面某块屏幕被整屏应用遮住时暂停该屏 GPU 更新。
    private bool Covered(View view)
    {
        IntPtr front=GetForegroundWindow();
        if(front==IntPtr.Zero||front==parent||front==GetShellWindow()||front==Handle||IsChild(parent,front))return false;
        Rect r;
        if(!GetWindowRect(front,out r))return false;
        Rectangle test=IsZoomed(front)?view.Work:view.Bounds;
        return r.L<=test.Left+1&&r.T<=test.Top+1&&r.R>=test.Right-1&&r.B>=test.Bottom-1;
    }

    // 每个控制器接收自己的配色、形态和遮挡状态。
    private void State()
    {
        if(!loaded||closing)return;
        foreach(View view in views){
            if(view.Page==null)continue;
            string message="{\"type\":\"state\",\"paused\":"+(paused?"true":"false")+
                ",\"hidden\":"+(view.Covered?"true":"false")+",\"clock\":"+(clockMenu.Checked?"true":"false")+
                ",\"theme\":"+view.Theme.ToString(CultureInfo.InvariantCulture)+
                ",\"form\":"+view.Form.ToString(CultureInfo.InvariantCulture)+"}";
            view.Page.PostWebMessageAsJson(message);
        }
    }

    // 只让鼠标所在屏跟随指针，避免跨屏时其他眼睛被拉向屏幕边缘。
    private void Tick(object sender,EventArgs args)
    {
        if(closing)return;
        double t=clock.Elapsed.TotalSeconds;
        if(t>=checkAt){
            checkAt=t+.32;
            if(exitSignal.WaitOne(0)||!IsWindow(parent)||
                GetParent(Handle)!=parent||(icons!=IntPtr.Zero&&!IsWindow(icons))){
                Record("已退出  原因=收到退出指令或桌面布局变化");
                Application.ExitThread();return;
            }
            Screen[] screens=CurrentScreens();
            if(LayoutChanged(screens)){ChangeLayout(screens);return;}
            if(activate.WaitOne(0))wantPanel=true;
            // Explorer 切换背景后可能重建 WorkerW。定期确认其存在，避免反复重排桌面。
            if(loaded&&(wantPanel||t>=nextLayerCheck)){
                nextLayerCheck=t+2;
                RestoreLayer();
                if(!layoutOk)return;
            }
            if(!loaded&&t>25){Fail(new TimeoutException());return;}
            bool changed=false;
            if(!verifyThemes&&(!proof||t>3.6)){
                foreach(View view in views){
                    bool next=Covered(view);
                    if(next!=view.Covered){view.Covered=next;changed=true;}
                }
                covered=views.TrueForAll(delegate(View view){return view.Covered;});
            }
            if(changed)State();
            int ms=!loaded||paused||covered?120:16;
            if(timer.Interval!=ms)timer.Interval=ms;
        }
        if(!loaded||paused||!layoutOk||t<nextSample)return;
        Point p=Cursor.Position;
        bool down=(GetAsyncKeyState(1)&0x8000)!=0;
        IntPtr window=WindowFromPoint(p);
        bool desktop=bounds.Contains(p)&&(window==parent||window==icons||IsChild(icons==IntPtr.Zero?GetShellWindow():icons,window));
        if(p==lastPoint&&down==lastDown&&desktop==lastValid&&t-lastNotify<1.5)return;
        nextSample=t+.011;
        lastNotify=t;lastPoint=p;lastDown=down;lastValid=desktop;
        foreach(View view in views){
            if(view.Page==null||view.Covered)continue;
            bool inside=view.Bounds.Contains(p);
            // 离开本屏时回传中心点，另一屏的瞳孔平滑回正；valid仍只允许本屏桌面蓄力。
            double gazeX=inside?(p.X-view.Bounds.Left)/(double)view.Bounds.Width:.5;
            double gazeY=inside?(p.Y-view.Bounds.Top)/(double)view.Bounds.Height:.5;
            view.Page.PostWebMessageAsJson(String.Format(CultureInfo.InvariantCulture,
                "{{\"type\":\"mouse\",\"x\":{0:F6},\"y\":{1:F6},\"down\":{2},\"valid\":{3}}}",
                gazeX,gazeY,
                down?"true":"false",inside&&desktop?"true":"false"));
        }
    }

    // 在托盘暂停或继续，暂停后不保留原来的蓄力。
    private void PauseClick(object sender,EventArgs e)
    {
        paused=!paused;
        pause.Text=paused?"继续动画":"暂停动画";
        if(panelToggle!=null)panelToggle.Text=pause.Text;
        UpdateThemeButtons();
        State();
        Record(paused?"动画已暂停":"动画已恢复");
    }

    // 切换本地时钟显示，不改变系统时间设置。
    private void ClockClick(object sender,EventArgs e){State();}

    // 交由主线程统一释放资源。
    private void ExitClick(object sender,EventArgs e){Record("已退出  原因=托盘退出");Application.ExitThread();}

    // 避免原生背景擦除时闪屏，窗口不接管用户输入。
    protected override void WndProc(ref Message m)
    {
        if(m.Msg==WmErase){m.Result=(IntPtr)1;return;}
        if(m.Msg==WmHitTest){m.Result=(IntPtr)(-1);return;}
        if(m.Msg==WmDestroy&&!closing)Application.ExitThread();
        base.WndProc(ref m);
    }

    // 只记录错误类型和错误码，不保存请求内容或系统路径。
    private static void Fail(Exception ex)
    {
        Trace.TraceError("渲染失败 类型={0} 代码={1}",ex.GetType().Name,ex.HResult);
        Record("渲染失败  类型="+ex.GetType().Name+" 代码="+ex.HResult);
        Application.ExitThread();
    }

    // 在销毁窗口之前关闭其渲染器和托盘，保留原桌面。
    public void Dispose()
    {
        closing=true;
        Application.Idle-=Initialize;
        timer.Dispose();
        previewRequest++;
        if(panel!=null&&!panel.IsDisposed)panel.Close();
        tray.Visible=false;
        tray.Dispose();
        menu.Dispose();
        icon.Dispose();
        CloseViews();
        engine=null;
        if(Handle!=IntPtr.Zero)DestroyHandle();
    }

    // 单实例重复启动唤起控制窗。仅显式退出指令和托盘操作会终止运行。
    [STAThread]
    public static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        verifyThemes=Array.IndexOf(args,"/verify-themes")>=0;
        proof=verifyThemes||Array.IndexOf(args,"/proof")>=0;
        try{
            bool first;
            using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\OrbitEye.Activate.99E250D1",out first))
            using(var closeSignal=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\OrbitEye.Exit.99E250D1")){
                if(Array.IndexOf(args,"/exit")>=0){if(!first)closeSignal.Set();return;}
                if(!first){signal.Set();return;}
                Directory.CreateDirectory(Cache);
                CoreWebView2Environment.SetLoaderDllFolderPath(Path.Combine(Home,"运行库"));
                IntPtr view;
                IntPtr host=FindHost(out view);
                if(host==IntPtr.Zero)throw new InvalidOperationException();
                using(var wallpaper=new Desktop(signal,closeSignal,host,view)){
                    wallpaper.Start();
                    Application.Run();
                }
            }
        }catch(Exception e){Fail(e);}
        if(!proof&&result.StartsWith("渲染失败"))
            MessageBox.Show("无法加载桌面层，请打开同目录的星蚀.html 体验互动。","星蚀",MessageBoxButtons.OK,MessageBoxIcon.Information);
    }
}
